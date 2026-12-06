import { beforeEach, describe, expect, it } from 'vitest'

import { journalPath } from '@/api/http'
import { setLocale } from '@/i18n/locale'
import type { EventLog } from '@/types/api'
import { formatSeconds, summarizeEvent } from '@/utils/eventLog'

function event(
  name: string,
  context: Record<string, unknown>,
  source: EventLog['source'] = 'server',
): EventLog {
  return {
    id: 1,
    occurred_at: '2026-12-05T18:40:12.345Z',
    source,
    event: name,
    level: 'info',
    user_id: 5,
    device_id: null,
    token_id: null,
    app_version: null,
    ip: null,
    context,
  }
}

describe('journalPath', () => {
  it('убирает строку запроса и прячет коды приглашений и ссылок на звонок', () => {
    expect(journalPath('chats/5/messages?before=10')).toBe('/api/chats/5/messages')
    expect(journalPath('/users?search=mama')).toBe('/api/users')
    expect(journalPath('invites/AbC123xyz')).toBe('/api/invites/{code}')
    expect(journalPath('call-links/QwErTy')).toBe('/api/call-links/{code}')
    expect(journalPath('call-links/QwErTy/join')).toBe('/api/call-links/{code}/join')
    expect(journalPath('attachments')).toBe('/api/attachments')
  })
})

describe('summarizeEvent', () => {
  beforeEach(() => setLocale('ru'))

  it('запрос с причиной 401', () => {
    expect(
      summarizeEvent(
        event('http', {
          method: 'GET',
          path: '/api/auth/me',
          status: 401,
          ms: 12,
          auth: { reason: 'token_expired' },
        }),
      ),
    ).toBe('GET /api/auth/me → 401 (токен истёк) · 12 мс')

    expect(
      summarizeEvent(
        event('http', {
          method: 'GET',
          path: '/api/chats',
          status: 401,
          ms: 3,
          auth: { reason: 'token_revoked', revoked_reason: 'ban' },
        }),
      ),
    ).toBe('GET /api/chats → 401 (токен отозван: блокировка) · 3 мс')
  })

  it('неверный пароль — текст ошибки от сервера; обрыв на клиенте — вид ошибки', () => {
    expect(
      summarizeEvent(
        event('http', {
          method: 'POST',
          path: '/api/auth/login',
          status: 401,
          ms: 80,
          error: 'Неверный email или пароль.',
        }),
      ),
    ).toBe('POST /api/auth/login → 401 (Неверный email или пароль.) · 80 мс')

    expect(
      summarizeEvent(
        event('http', { method: 'GET', path: '/api/chats', error: 'network', ms: 5 }, 'web'),
      ),
    ).toBe('GET /api/chats → нет связи · 5 мс')
  })

  it('сокет, токены, выход и неизвестные события', () => {
    expect(
      summarizeEvent(event('ws.closed', { by: 'network', code: 1006, duration_s: 300 }, 'socket')),
    ).toBe('сокет закрыт: сеть, код 1006, 5 мин')
    expect(summarizeEvent(event('auth.token_revoked', { reason: 'password_reset' }))).toBe(
      'токен отозван: сброс пароля',
    )
    expect(
      summarizeEvent(event('auth.expired', { reason: 'socket_unauthorized', page: '/' }, 'web')),
    ).toBe('выкинуло из аккаунта: сокет не принял вход, /')
    expect(summarizeEvent(event('app.state', { state: 'hidden' }, 'web'))).toBe(
      'страница: свёрнуто',
    )
    expect(summarizeEvent(event('vpn.connect', { ok: false, server: 'nl' }, 'android'))).toBe(
      'ok=false, server=nl',
    )
  })

  it('длительности', () => {
    expect(formatSeconds(45)).toBe('45 с')
    expect(formatSeconds(4000)).toBe('1 ч 6 мин')
  })
})
