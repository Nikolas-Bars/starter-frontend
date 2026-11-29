import type { AppRelease } from '@/types/api'

/**
 * Последняя версия приложения для Android: сервер раздаёт её из /downloads/ (scripts/publish-apk.sh
 * в starter-mobile). Не API — обычный файл сайта; нет файла (локально) — null
 */
export async function latestAppRelease(): Promise<AppRelease | null> {
  try {
    const response = await fetch('/downloads/latest.json', { cache: 'no-cache' })
    if (!response.ok) {
      return null
    }
    const release = (await response.json()) as Partial<AppRelease>
    return typeof release.url === 'string' && typeof release.versionName === 'string'
      ? (release as AppRelease)
      : null
  } catch {
    return null
  }
}
