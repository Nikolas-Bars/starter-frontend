import { i18n, intlLocale, t, type MessageKey } from '@/i18n'
import type { EventLog } from '@/types/api'

type Context = Record<string, unknown>

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Перевод значения из словаря (`eventLog.authReason.token_expired`), неизвестное — как есть */
function known(group: string, value: unknown): string {
  const text = str(value) ?? String(value ?? '?')
  const key = `eventLog.${group}.${text}`
  return i18n.global.te(key) ? t(key as MessageKey) : text
}

/** 45 → «45 с», 300 → «5 мин», 4000 → «1 ч 6 мин» */
export function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) {
    return t('eventLog.duration.s', { n: total })
  }
  if (total < 3600) {
    return t('eventLog.duration.m', { n: Math.floor(total / 60) })
  }
  return t('eventLog.duration.h', {
    h: Math.floor(total / 3600),
    m: Math.floor((total % 3600) / 60),
  })
}

function formatMs(ms: unknown): string | null {
  const value = num(ms)
  return value === null ? null : t('eventLog.ms', { n: value })
}

/** Время строки журнала: «05.12, 18:40:12.345» по часам браузера */
export function formatEventTime(iso: string): string {
  const date = new Date(iso)
  const main = new Intl.DateTimeFormat(intlLocale(), {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date)
  return `${main}.${String(date.getMilliseconds()).padStart(3, '0')}`
}

function formatDate(iso: unknown): string {
  const value = str(iso)
  if (value === null) {
    return '?'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(intlLocale(), {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date)
}

/** «GET /api/auth/me → 401 (токен истёк) · 12 мс» — и для сервера, и для клиентов */
function summarizeHttp(context: Context): string {
  const method = str(context.method) ?? ''
  const path = str(context.path) ?? '?'
  const status = num(context.status)
  const auth = context.auth as Context | undefined
  let result: string
  if (status !== null && status !== 0) {
    result = String(status)
    if (status === 401 && auth && typeof auth === 'object') {
      const revoked = str(auth.revoked_reason)
      const reason = known('authReason', auth.reason)
      result += revoked ? ` (${reason}: ${known('revokeReason', revoked)})` : ` (${reason})`
    } else if (status >= 400 && str(context.error)) {
      // Без причины входа (например, неверный пароль на auth/login) — текст ошибки от сервера
      result += ` (${str(context.error)})`
    }
  } else {
    result = known('netError', context.error ?? 'network')
  }
  const ms = formatMs(context.ms)
  return [`${method} ${path} → ${result}`.trim(), ms].filter(Boolean).join(' · ')
}

/** Остальное — «ключ=значение» первых простых полей */
function summarizeGeneric(context: Context): string {
  return Object.entries(context)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .slice(0, 5)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(', ')
}

function wsClosedServer(context: Context): string {
  const parts = [known('closedBy', context.by ?? 'unknown')]
  const code = num(context.code)
  if (code !== null) {
    parts.push(t('eventLog.summary.code', { code }))
  }
  const duration = num(context.duration_s)
  if (duration !== null) {
    parts.push(formatSeconds(duration))
  }
  return t('eventLog.summary.wsClosed', { details: parts.join(', ') })
}

function wsCloseClient(context: Context): string {
  const parts = [t('eventLog.summary.code', { code: num(context.code) ?? '?' })]
  const reason = str(context.reason)
  if (reason) {
    parts.push(`«${reason}»`)
  }
  const after = num(context.after_s)
  if (after !== null) {
    parts.push(t('eventLog.summary.after', { duration: formatSeconds(after) }))
  }
  if (context.was_open === false) {
    parts.push(t('eventLog.summary.notReady'))
  }
  return t('eventLog.summary.wsClose', { details: parts.join(', ') })
}

function callId(context: Context): string {
  const id = num(context.call_id)
  return id === null ? '' : `#${id}`
}

/** Одна строка по-человечески о событии журнала */
export function summarizeEvent(item: EventLog): string {
  const context = item.context ?? {}
  try {
    switch (item.event) {
      case 'http':
        return summarizeHttp(context)
      case 'ws.connected':
        return t('eventLog.summary.wsConnected')
      case 'ws.auth_failed':
        return t('eventLog.summary.wsAuthFailed', { code: num(context.code) ?? 4401 })
      case 'ws.closed':
        return wsClosedServer(context)
      case 'ws.server_started':
        return t('eventLog.summary.wsServerStarted')
      case 'ws.server_stopped':
        return t('eventLog.summary.wsServerStopped', { count: num(context.connections) ?? 0 })
      case 'auth.token_issued':
        return context.expires_at
          ? t('eventLog.summary.tokenIssued', {
              name: str(context.name) ?? '?',
              date: formatDate(context.expires_at),
            })
          : t('eventLog.summary.tokenIssuedForever', { name: str(context.name) ?? '?' })
      case 'auth.token_revoked':
        return t('eventLog.summary.tokenRevoked', { reason: known('revokeReason', context.reason) })
      case 'app.start':
        return t('eventLog.summary.appStart', {
          details: [str(context.ua), str(context.path)].filter(Boolean).join(', '),
        }).replace(/: $/, '')
      case 'app.state':
        return t('eventLog.summary.appState', { state: known('appState', context.state) })
      case 'net.change':
        if (typeof context.online === 'boolean') {
          return t(context.online ? 'eventLog.summary.netOnline' : 'eventLog.summary.netOffline')
        }
        return `${t('eventLog.summary.netChange')}: ${summarizeGeneric(context)}`
      case 'ws.open':
        return t('eventLog.summary.wsOpen', { ms: formatMs(context.ms) ?? '?' })
      case 'ws.close':
        return wsCloseClient(context)
      case 'ws.reconnect':
        return t('eventLog.summary.wsReconnect', {
          attempt: num(context.attempt) ?? '?',
          delay: formatMs(context.delay_ms) ?? '?',
        })
      case 'ws.ticket_failed':
        return t('eventLog.summary.wsTicketFailed', {
          error:
            num(context.status) !== null && context.status !== 0
              ? String(context.status)
              : known('netError', 'network'),
        })
      case 'ws.unauthorized':
        return t('eventLog.summary.wsUnauthorized')
      case 'ws.disconnect':
        return t('eventLog.summary.wsDisconnect')
      case 'auth.restore':
        return (
          known('restore', context.result) + (num(context.status) ? ` (${context.status})` : '')
        )
      case 'auth.login':
      case 'auth.register':
      case 'auth.guest_join':
        return known('authEvent', item.event.slice(5))
      case 'auth.login_failed':
      case 'auth.register_failed':
      case 'auth.guest_join_failed':
        return t('eventLog.summary.authFailed', {
          action: known('authEvent', item.event.slice(5, -7)),
          status: num(context.status) ?? known('netError', 'network'),
        })
      case 'auth.logout':
        return t('eventLog.summary.logout', { reason: known('logoutReason', context.reason) })
      case 'auth.expired':
        return t('eventLog.summary.expired', {
          reason: [known('expiredReason', context.reason), str(context.path) ?? str(context.page)]
            .filter(Boolean)
            .join(', '),
        })
      case 'js.error':
        return t('eventLog.summary.jsError', { message: str(context.message) ?? '?' })
      case 'call.phase':
        return t('eventLog.summary.callPhase', {
          id: callId(context),
          from: str(context.from) ?? '?',
          to: str(context.to) ?? '?',
        })
      case 'call.end':
        return t('eventLog.summary.callEnd', {
          id: callId(context),
          reason: str(context.reason) ?? '?',
        })
      case 'call.failed':
        return t('eventLog.summary.callFailed', { error: str(context.error) ?? '?' })
      case 'call.peer':
        return t('eventLog.summary.callPeer', {
          id: callId(context),
          state: str(context.state) ?? '?',
        })
      case 'call.reconnecting':
        return t(
          context.active ? 'eventLog.summary.callReconnecting' : 'eventLog.summary.callReconnected',
          { id: callId(context) },
        )
      default:
        return summarizeGeneric(context)
    }
  } catch {
    return summarizeGeneric(context)
  }
}
