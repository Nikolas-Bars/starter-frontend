/** Кто шлёт запросы: сервер пишет это в журнал событий рядом с каждым запросом и сокетом */

export const CLIENT_PLATFORM = 'web'

export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

const DEVICE_KEY = 'device_id'

const DEVICE_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

let cached: string | null = null

function randomId(): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) {
    return uuid
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/**
 * Случайный id этого браузера: один на установку, живёт в localStorage. По нему в журнале
 * связываются события до входа и после выхода с событиями пользователя
 */
export function deviceId(): string {
  if (cached !== null) {
    return cached
  }
  try {
    const stored = localStorage.getItem(DEVICE_KEY)
    if (stored !== null && DEVICE_PATTERN.test(stored)) {
      cached = stored
      return stored
    }
    cached = randomId()
    localStorage.setItem(DEVICE_KEY, cached)
  } catch {
    cached ??= randomId()
  }
  return cached
}

/** Заголовки X-Device-Id, X-Client-Platform, X-App-Version для любого запроса к API */
export function clientHeaders(): Record<string, string> {
  return {
    'X-Device-Id': deviceId(),
    'X-Client-Platform': CLIENT_PLATFORM,
    'X-App-Version': APP_VERSION,
  }
}
