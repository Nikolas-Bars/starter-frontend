import type { ApiResponse, ValidationErrors } from '@/types/api'
import { tokenStorage } from '@/api/tokenStorage'
import { t } from '@/i18n'
import { locale } from '@/i18n/locale'
import { clientHeaders } from '@/journal/client'
import { journal } from '@/journal/journal'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: ValidationErrors = {},
  ) {
    super(message)
    this.name = 'ApiError'
  }

  get isUnauthorized(): boolean {
    return this.status === 401
  }
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const baseUrl = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')

/**
 * Путь запроса для журнала: без строки запроса (там поиск по нику и подписи файлов) и без кодов
 * приглашений и ссылок на звонок
 */
export function journalPath(path: string): string {
  const clean = path
    .replace(/[?#].*$/, '')
    .replace(/^\/+/, '')
    .replace(/^\/?api\//, '')
  return `/api/${clean.replace(/^(invites|call-links)\/[^/]+/, '$1/{code}')}`
}

/** Почему запрос не дошёл: offline — браузер знает, что сети нет; aborted — отменили сами */
export function networkErrorKind(reason: unknown): string {
  if (reason instanceof DOMException && reason.name === 'AbortError') {
    return 'aborted'
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline'
  }
  return 'network'
}

/** Записывает запрос в журнал: 4xx — warn, 5xx и обрыв — error */
export function logRequest(
  method: string,
  path: string,
  startedAt: number,
  outcome: { status: number } | { error: string },
): void {
  const ms = Math.round(performance.now() - startedAt)
  const data = { method, path: journalPath(path), ...outcome, ms }
  const level =
    'error' in outcome
      ? outcome.error === 'aborted'
        ? 'info'
        : 'error'
      : outcome.status >= 500 || outcome.status === 0
        ? 'error'
        : outcome.status >= 400
          ? 'warn'
          : 'info'
  journal.log('http', data, level)
}

/** Полный адрес для относительной ссылки от API (например, url вложения: /api/files/…) */
export function apiUrl(path: string): string {
  return `${baseUrl}${path}`
}

/**
 * Запрос к API: подставляет Bearer-токен и разворачивает ответ до поля data.
 * Любой ответ не из диапазона 2xx превращается в ApiError с текстом от бэкенда.
 */
export async function request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Language': locale.value,
    ...clientHeaders(),
  }

  // Для FormData границу multipart подставит сам браузер
  const form = body instanceof FormData
  if (body !== undefined && !form) {
    headers['Content-Type'] = 'application/json'
  }

  const token = tokenStorage.get()
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const startedAt = performance.now()

  let response: Response
  try {
    response = await fetch(`${baseUrl}/api/${path.replace(/^\/+/, '')}`, {
      method,
      headers,
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    })
  } catch (reason) {
    logRequest(method, path, startedAt, { error: networkErrorKind(reason) })
    throw new ApiError(t('errors.network'), 0)
  }

  logRequest(method, path, startedAt, { status: response.status })

  const payload = (await response.json().catch(() => null)) as ApiResponse<T> | null

  if (!response.ok || payload === null) {
    throw new ApiError(
      payload?.message || t('errors.requestFailed', { status: response.status }),
      response.status,
      payload?.errors ?? {},
    )
  }

  return payload.data
}

export const http = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
}
