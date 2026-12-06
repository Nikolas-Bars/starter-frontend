import { journal } from '@/journal/journal'

const STACK_LINES = 5

const BROWSERS: [RegExp, string][] = [
  [/Edg\/(\d+)/, 'Edge'],
  [/YaBrowser\/(\d+)/, 'Yandex'],
  [/OPR\/(\d+)/, 'Opera'],
  [/SamsungBrowser\/(\d+)/, 'Samsung'],
  [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/Version\/(\d+).*Safari/, 'Safari'],
]

const SYSTEMS: [RegExp, string][] = [
  [/Android ([\d.]+)/, 'Android'],
  [/(?:iPhone|CPU) OS ([\d_]+)/, 'iOS'],
  [/Windows NT ([\d.]+)/, 'Windows'],
  [/Mac OS X ([\d_]+)/, 'macOS'],
  [/Linux()/, 'Linux'],
]

function detect(userAgent: string, table: [RegExp, string][]): string {
  for (const [pattern, name] of table) {
    const match = pattern.exec(userAgent)
    if (match) {
      const version = (match[1] ?? '').replace(/_/g, '.')
      return version === '' ? name : `${name} ${version}`
    }
  }
  return 'unknown'
}

/** «Chrome 131 · Android 14» вместо полной строки User-Agent */
export function shortUserAgent(userAgent: string): string {
  return `${detect(userAgent, BROWSERS)} · ${detect(userAgent, SYSTEMS)}`
}

function stackHead(stack: unknown): string | undefined {
  return typeof stack === 'string' ? stack.split('\n').slice(0, STACK_LINES).join('\n') : undefined
}

function errorData(reason: unknown): Record<string, unknown> {
  if (reason instanceof Error) {
    return { name: reason.name, message: reason.message, stack: stackHead(reason.stack) }
  }
  return { message: String(reason) }
}

/**
 * Жизнь страницы в журнале: запуск, сворачивание, сеть, необработанные ошибки. Вызывается
 * один раз из main.ts до монтирования приложения
 */
export function installAppJournal(): void {
  journal.log('app.start', {
    ua: shortUserAgent(navigator.userAgent),
    language: navigator.language,
    path: pagePath(window.location.pathname),
    online: navigator.onLine,
    standalone: window.matchMedia?.('(display-mode: standalone)').matches ?? false,
  })

  // Слушатели журнала — раньше, чем у самого журнала: «свернули» уйдёт в той же отправке
  document.addEventListener('visibilitychange', () => {
    journal.log('app.state', { state: document.visibilityState })
  })
  window.addEventListener('online', () => journal.log('net.change', { online: true }))
  window.addEventListener('offline', () => journal.log('net.change', { online: false }, 'warn'))

  window.addEventListener('error', (event: ErrorEvent) => {
    journal.log(
      'js.error',
      {
        kind: 'error',
        message: event.message,
        source: event.filename ? event.filename.replace(/\?.*$/, '') : undefined,
        line: event.lineno,
        column: event.colno,
        stack: stackHead((event.error as Error | undefined)?.stack),
      },
      'error',
    )
  })
  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    journal.log('js.error', { kind: 'unhandledrejection', ...errorData(event.reason) }, 'error')
  })

  journal.start()
}

/** Страница без кодов приглашения и ссылки для звонка: /invite/{code}, /c/{code} */
export function pagePath(path: string): string {
  return path.replace(/^\/(invite|c)\/[^/]+/, '/$1/{code}')
}
