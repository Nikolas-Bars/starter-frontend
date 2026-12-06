import { tokenStorage } from '@/api/tokenStorage'
import { clientHeaders, deviceId, APP_VERSION, CLIENT_PLATFORM } from '@/journal/client'

export type JournalLevel = 'info' | 'warn' | 'error'

export type JournalData = Record<string, unknown>

/** Событие в формате POST /api/client-events */
export interface JournalEvent {
  at: string
  event: string
  level: JournalLevel
  data?: JournalData
}

export interface JournalOptions {
  /** Выключенный журнал ничего не копит и не отправляет (так под Vitest) */
  enabled?: boolean
  /** Полный адрес POST /api/client-events */
  endpoint: string
  storage?: Storage | null
  fetch?: typeof fetch
  now?: () => number
  token?: () => string | null
  /** Не больше стольких событий в очереди; старые выпадают */
  maxEvents?: number
  /** И не больше стольких байт JSON */
  maxBytes?: number
  /** data одного события длиннее — обрезается */
  maxDataBytes?: number
  batchSize?: number
  flushIntervalMs?: number
}

export interface Journal {
  /** Записать событие. Никогда не бросает и не ждёт сети */
  log(event: string, data?: JournalData, level?: JournalLevel): void
  /** Отправить накопленное. keepalive — страница уходит в фон или закрывается */
  flush(options?: { keepalive?: boolean }): Promise<void>
  /** Периодическая отправка, отправка при сворачивании и при появлении сети */
  start(): void
  stop(): void
  /** Сколько событий ждут отправки */
  readonly size: number
}

const STORAGE_PREFIX = 'event_journal:'
/** Очередь вкладки, которая столько не обновлялась, считается брошенной: её забирает новая вкладка */
const STALE_TAB_MS = 5 * 60 * 1000
const SAVE_DELAY_MS = 1000
const FIRST_FLUSH_MS = 5000
const ERROR_FLUSH_MS = 2000
const MAX_RETRY_MS = 10 * 60 * 1000
/** Тело keepalive-запроса ограничено 64 КБ */
/** Браузер не отправит keepalive-запрос больше 64 КБ; считаем байты UTF-8 с запасом на обёртку */
const KEEPALIVE_MAX_BYTES = 50_000
/** Сколько пачек подряд отправляем за раз */
const MAX_ROUNDS = 5
const MAX_STRING = 500
const MAX_DEPTH = 4
const REDACTED = '[скрыто]'
/**
 * Ключи, значения которых в журнал не попадают никогда: пароли, токены, билеты, коды приглашений,
 * email и тексты сообщений. Это страховка — сами события такого не передают
 */
const SECRET_KEY =
  /^(password\w*|.*_password|.*token|secret|ticket|authorization|cookie|email|body|text|invite_code|signature)$/i

interface Queued {
  event: JournalEvent
  size: number
}

type SendResult = 'sent' | 'retry' | 'drop'

/** Копия данных без секретов, с ограниченной глубиной и длиной строк */
function scrub(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value
  }
  if (value instanceof Error) {
    return { name: value.name, message: scrub(value.message, depth) }
  }
  if (depth >= MAX_DEPTH) {
    return '[…]'
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrub(item, depth + 1))
  }
  if (typeof value === 'object') {
    const result: JournalData = {}
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined && typeof item !== 'function') {
        result[key] = SECRET_KEY.test(key) ? REDACTED : scrub(item, depth + 1)
      }
    }
    return result
  }
  return String(value)
}

/** Данные события: без секретов и не длиннее maxBytes в JSON */
export function prepareData(
  data: JournalData | undefined,
  maxBytes: number,
): JournalData | undefined {
  if (data === undefined || data === null) {
    return undefined
  }
  const clean = scrub(data, 0) as JournalData
  const json = JSON.stringify(clean)
  if (json.length <= maxBytes) {
    return clean
  }
  return { truncated: true, json: json.slice(0, Math.max(0, maxBytes - 40)) }
}

function isEvent(value: unknown): value is JournalEvent {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const event = value as Partial<JournalEvent>
  return (
    typeof event.at === 'string' &&
    typeof event.event === 'string' &&
    (event.level === 'info' || event.level === 'warn' || event.level === 'error')
  )
}

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/**
 * Журнал событий клиента: копит события в памяти (и в localStorage — на случай закрытия вкладки),
 * отправляет пачками в POST /api/client-events. Отправка идёт мимо http.ts, чтобы сама себя
 * не записывала в журнал
 */
export function createJournal(options: JournalOptions): Journal {
  const enabled = options.enabled ?? true
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args))
  const now = options.now ?? Date.now
  const token = options.token ?? (() => null)
  const maxEvents = options.maxEvents ?? 500
  const maxBytes = options.maxBytes ?? 300_000
  const maxDataBytes = options.maxDataBytes ?? 2048
  const batchSize = options.batchSize ?? 200
  const flushIntervalMs = options.flushIntervalMs ?? 30_000

  const tabKey = `${STORAGE_PREFIX}${now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  let queue: Queued[] = []
  let bytes = 0
  let inFlight: Promise<void> | null = null
  let failures = 0
  let retryAt = 0
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let soonTimer: ReturnType<typeof setTimeout> | null = null
  let intervalTimer: ReturnType<typeof setInterval> | null = null
  let firstTimer: ReturnType<typeof setTimeout> | null = null
  let started = false

  function trim(): void {
    while (queue.length > maxEvents || (bytes > maxBytes && queue.length > 0)) {
      bytes -= queue.shift()?.size ?? 0
    }
  }

  function recount(): void {
    bytes = queue.reduce((sum, item) => sum + item.size, 0)
    trim()
  }

  function push(event: JournalEvent): void {
    // Байты UTF-8, а не символы: кириллица занимает вдвое больше
    const size = utf8Bytes(JSON.stringify(event))
    queue.push({ event, size })
    bytes += size
    trim()
  }

  function remove(batch: Queued[]): void {
    const sent = new Set(batch)
    queue = queue.filter((item) => !sent.has(item))
    recount()
  }

  /** Забираем очереди закрытых вкладок: что не успело уйти, отправим мы */
  function restore(): void {
    if (storage === null) {
      return
    }
    try {
      const claimed: JournalEvent[] = []
      for (let index = storage.length - 1; index >= 0; index--) {
        const key = storage.key(index)
        if (key === null || !key.startsWith(STORAGE_PREFIX)) {
          continue
        }
        const stored = JSON.parse(storage.getItem(key) ?? 'null') as {
          updated?: unknown
          events?: unknown
        } | null
        const updated = typeof stored?.updated === 'number' ? stored.updated : 0
        if (now() - updated < STALE_TAB_MS) {
          continue
        }
        storage.removeItem(key)
        if (Array.isArray(stored?.events)) {
          claimed.push(...stored.events.filter(isEvent))
        }
      }
      claimed.sort((a, b) => a.at.localeCompare(b.at)).forEach(push)
    } catch {
      // Испорченное хранилище не должно мешать работе
    }
  }

  /** abandoned — вкладка закрывается: её очередь сразу может забрать следующая */
  function save(abandoned = false): void {
    if (saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (storage === null) {
      return
    }
    try {
      if (queue.length === 0) {
        storage.removeItem(tabKey)
      } else {
        const events = queue.map((item) => item.event)
        storage.setItem(tabKey, JSON.stringify({ updated: abandoned ? 0 : now(), events }))
      }
    } catch {
      // Хранилище переполнено или запрещено — живём на очереди в памяти
    }
  }

  function scheduleSave(): void {
    if (saveTimer === null) {
      saveTimer = setTimeout(save, SAVE_DELAY_MS)
    }
  }

  function scheduleSoonFlush(): void {
    if (started && soonTimer === null) {
      soonTimer = setTimeout(() => {
        soonTimer = null
        void flush()
      }, ERROR_FLUSH_MS)
    }
  }

  function log(event: string, data?: JournalData, level: JournalLevel = 'info'): void {
    if (!enabled) {
      return
    }
    try {
      const entry: JournalEvent = {
        at: new Date(now()).toISOString(),
        event: event.slice(0, 64),
        level,
      }
      const prepared = prepareData(data, maxDataBytes)
      if (prepared !== undefined) {
        entry.data = prepared
      }
      push(entry)
      scheduleSave()
      if (level === 'error') {
        scheduleSoonFlush()
      }
    } catch {
      // Журнал не должен ломать приложение
    }
  }

  function takeBatch(keepalive: boolean): Queued[] {
    const batch: Queued[] = []
    let size = 0
    for (const item of queue) {
      if (batch.length >= batchSize || (keepalive && size + item.size > KEEPALIVE_MAX_BYTES)) {
        break
      }
      batch.push(item)
      size += item.size
    }
    return batch
  }

  async function post(
    batch: Queued[],
    keepalive: boolean,
    withToken: boolean,
  ): Promise<SendResult> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...clientHeaders(),
    }
    const bearer = withToken ? token() : null
    if (bearer) {
      headers.Authorization = `Bearer ${bearer}`
    }
    const body = JSON.stringify({
      device_id: deviceId(),
      platform: CLIENT_PLATFORM,
      app_version: APP_VERSION,
      sent_at: new Date(now()).toISOString(),
      events: batch.map((item) => item.event),
    })

    let response: Response
    try {
      response = await send(options.endpoint, { method: 'POST', headers, body, keepalive })
    } catch {
      return 'retry'
    }
    if (response.ok) {
      return 'sent'
    }
    // Журнал принимается и без входа: с недействительным токеном отправим ещё раз без него
    if (response.status === 401 && bearer) {
      return post(batch, keepalive, false)
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      return 'retry'
    }
    // Остальные 4xx повторять бессмысленно: пачку отбрасываем, чтобы она не застряла навсегда
    return 'drop'
  }

  async function run(keepalive: boolean): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS && queue.length > 0; round++) {
      const batch = takeBatch(keepalive)
      if (batch.length === 0) {
        return
      }
      // keepalive-запрос переживёт закрытие страницы, а ответ на него — нет: пачку убираем сразу,
      // иначе следующая вкладка отправит её ещё раз. Не ушла, а страница жива — вернём в очередь
      if (keepalive) {
        remove(batch)
      }
      const result = await post(batch, keepalive, true)
      if (result === 'retry') {
        if (keepalive) {
          queue = [...batch, ...queue]
          recount()
        }
        failures += 1
        retryAt = now() + Math.min(flushIntervalMs * 2 ** (failures - 1), MAX_RETRY_MS)
        save()
        return
      }
      failures = 0
      retryAt = 0
      remove(batch)
      save()
      if (keepalive) {
        return
      }
    }
  }

  function flush({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> {
    if (!enabled) {
      return Promise.resolve()
    }
    if (inFlight !== null) {
      return inFlight
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    if (queue.length === 0 || offline || (!keepalive && now() < retryAt)) {
      return Promise.resolve()
    }
    inFlight = run(keepalive)
      .catch(() => undefined)
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  function onVisibility(): void {
    if (document.visibilityState === 'hidden') {
      save()
      void flush({ keepalive: true })
    }
  }

  /**
   * Страница закрывается или перезагружается (на visibilitychange уже ушёл keepalive): остаток
   * оставляем в хранилище для следующей вкладки и забываем, чтобы не отправить его дважды
   */
  function onPageHide(): void {
    save(true)
    queue = []
    bytes = 0
  }

  /** Страница вернулась из кэша истории: забираем свою очередь обратно, если её не взяли */
  function onPageShow(event: PageTransitionEvent): void {
    if (event.persisted) {
      restore()
    }
  }

  function onOnline(): void {
    retryAt = 0
    void flush()
  }

  function tick(): void {
    // Обновляем отметку времени очереди: живую вкладку другие не обворуют
    save()
    void flush()
  }

  function start(): void {
    if (!enabled || started) {
      return
    }
    started = true
    restore()
    intervalTimer = setInterval(tick, flushIntervalMs)
    firstTimer = setTimeout(() => void flush(), FIRST_FLUSH_MS)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onOnline)
  }

  function stop(): void {
    if (!started) {
      return
    }
    started = false
    for (const timer of [saveTimer, soonTimer, firstTimer]) {
      if (timer !== null) {
        clearTimeout(timer)
      }
    }
    saveTimer = soonTimer = firstTimer = null
    if (intervalTimer !== null) {
      clearInterval(intervalTimer)
      intervalTimer = null
    }
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('pageshow', onPageShow)
    window.removeEventListener('online', onOnline)
  }

  return {
    log,
    flush,
    start,
    stop,
    get size() {
      return queue.length
    },
  }
}

const apiBase = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')

/** Журнал приложения. Под Vitest выключен: тесты не ждут лишних запросов */
export const journal = createJournal({
  enabled: import.meta.env.MODE !== 'test',
  endpoint: `${apiBase}/api/client-events`,
  token: () => tokenStorage.get(),
})

const encoder = new TextEncoder()

function utf8Bytes(text: string): number {
  return encoder.encode(text).length
}
