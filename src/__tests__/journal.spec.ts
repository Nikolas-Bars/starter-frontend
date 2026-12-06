import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createJournal, prepareData, type JournalOptions } from '@/journal/journal'

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>

function reply(status: number): Response {
  return new Response(JSON.stringify({ data: { stored: 1 } }), { status })
}

/** События из тела каждого отправленного запроса */
function sentBatches(fetchMock: FetchMock): string[][] {
  return fetchMock.mock.calls.map(([, init]) => {
    const body = JSON.parse(String(init?.body)) as { events: { event: string }[] }
    return body.events.map((event) => event.event)
  })
}

describe('journal', () => {
  let fetchMock: FetchMock
  let clock: number

  function make(options: Partial<JournalOptions> = {}) {
    return createJournal({
      endpoint: 'http://api.test/api/client-events',
      storage: null,
      fetch: fetchMock,
      now: () => clock,
      ...options,
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    clock = Date.parse('2026-12-06T10:00:00.000Z')
    fetchMock = vi.fn<typeof fetch>(async () => reply(200))
    localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('хранит не больше maxEvents событий и не больше maxBytes: старые выпадают', () => {
    const journal = make({ maxEvents: 3 })
    for (let index = 0; index < 5; index++) {
      journal.log(`e${index}`)
    }
    expect(journal.size).toBe(3)

    const small = make({ maxBytes: 300 })
    for (let index = 0; index < 20; index++) {
      small.log('event', { index })
    }
    expect(small.size).toBeGreaterThan(0)
    expect(small.size).toBeLessThan(20)
  })

  it('обрезает длинные данные и прячет секреты', () => {
    const data = prepareData(
      { list: 'x'.repeat(400), more: 'y'.repeat(400), extra: 'z'.repeat(400) },
      500,
    )
    expect(data).toMatchObject({ truncated: true })
    expect(JSON.stringify(data).length).toBeLessThan(600)

    expect(
      prepareData(
        {
          password: 'p',
          access_token: 't',
          email: 'a@b.c',
          body: 'привет',
          nested: { ticket: 'x' },
          code: 1006,
        },
        2048,
      ),
    ).toEqual({
      password: '[скрыто]',
      access_token: '[скрыто]',
      email: '[скрыто]',
      body: '[скрыто]',
      nested: { ticket: '[скрыто]' },
      code: 1006,
    })
  })

  it('отправляет пачками по batchSize с заголовками устройства и токеном', async () => {
    const journal = make({ batchSize: 2, token: () => '1|secret' })
    for (let index = 0; index < 5; index++) {
      journal.log(`e${index}`, undefined, 'warn')
    }

    await journal.flush()

    expect(sentBatches(fetchMock)).toEqual([['e0', 'e1'], ['e2', 'e3'], ['e4']])
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe('http://api.test/api/client-events')
    const headers = init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer 1|secret')
    expect(headers['X-Client-Platform']).toBe('web')
    expect(headers['X-Device-Id']).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(body).toMatchObject({ platform: 'web', sent_at: '2026-12-06T10:00:00.000Z' })
    expect(body.events).toEqual([
      { at: '2026-12-06T10:00:00.000Z', event: 'e0', level: 'warn' },
      { at: '2026-12-06T10:00:00.000Z', event: 'e1', level: 'warn' },
    ])
    expect(journal.size).toBe(0)
  })

  it('при ошибке сервера или сети оставляет события и повторяет только после паузы', async () => {
    const journal = make({ flushIntervalMs: 1000 })
    journal.log('a')
    fetchMock.mockResolvedValueOnce(reply(500)).mockRejectedValueOnce(new TypeError('offline'))

    await journal.flush()
    expect(journal.size).toBe(1)

    // Пауза ещё не прошла — не стучимся
    await journal.flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    clock += 1000
    await journal.flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(journal.size).toBe(1)

    // Вторая неудача — пауза вдвое длиннее
    clock += 1000
    await journal.flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    clock += 1000
    await journal.flush()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(journal.size).toBe(0)
  })

  it('с недействительным токеном отправляет ещё раз без него; 422 отбрасывает пачку', async () => {
    const journal = make({ token: () => '1|revoked' })
    journal.log('a')
    fetchMock.mockResolvedValueOnce(reply(401))

    await journal.flush()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const retryHeaders = (fetchMock.mock.calls[1]?.[1]?.headers ?? {}) as Record<string, string>
    expect(retryHeaders.Authorization).toBeUndefined()
    expect(journal.size).toBe(0)

    journal.log('bad')
    fetchMock.mockResolvedValueOnce(reply(422))
    await journal.flush()
    expect(journal.size).toBe(0)
  })

  it('никогда не бросает: ни из log, ни из flush', async () => {
    const broken = {
      get length(): number {
        throw new Error('storage')
      },
      setItem() {
        throw new Error('quota')
      },
    } as unknown as Storage
    fetchMock.mockImplementation(() => {
      throw new Error('boom')
    })
    const journal = make({ storage: broken })
    const circular: Record<string, unknown> = {}
    circular.self = circular

    expect(() => journal.log('x', circular)).not.toThrow()
    expect(() => journal.start()).not.toThrow()
    await expect(journal.flush()).resolves.toBeUndefined()
    vi.advanceTimersByTime(5000)
    journal.stop()
  })

  it('забирает очередь закрытой вкладки из localStorage и отправляет её', async () => {
    const closed = make({ storage: localStorage })
    closed.log('from-closed-tab')
    closed.start()
    window.dispatchEvent(new Event('pagehide'))
    closed.stop()
    expect(closed.size).toBe(0)

    const next = make({ storage: localStorage })
    next.start()
    expect(next.size).toBe(1)
    await next.flush()
    next.stop()

    expect(sentBatches(fetchMock)).toEqual([['from-closed-tab']])
    expect(Object.keys(localStorage).filter((key) => key.startsWith('event_journal:'))).toEqual([])
  })

  it('выключенный журнал ничего не копит и не отправляет', async () => {
    const journal = make({ enabled: false })
    journal.log('a')
    await journal.flush()
    expect(journal.size).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('pagePath', () => {
  it('скрывает коды приглашения и ссылки для звонка', async () => {
    const { pagePath } = await import('@/journal/lifecycle')
    expect(pagePath('/invite/AbC123')).toBe('/invite/{code}')
    expect(pagePath('/c/xyz')).toBe('/c/{code}')
    expect(pagePath('/chats/5')).toBe('/chats/5')
  })
})
