import { http } from '@/api/http'
import type { Invite, InviteLink } from '@/types/api'

/** Регистрация только по приглашению: у каждого своя ссылка {сайт}/invite/{code} */
export const invitesApi = {
  own: () => http.get<InviteLink>('invite-link'),
  /** Старая ссылка сразу перестаёт работать */
  rotate: () => http.post<InviteLink>('invite-link/rotate'),
  /** Без входа: кто зовёт; 404 — ссылка не работает */
  show: (code: string) => http.get<Invite>(`invites/${encodeURIComponent(code)}`),
}

/** Адрес, который пользователь отправляет тому, кого зовёт */
export function inviteUrl(code: string): string {
  return `${window.location.origin}/invite/${code}`
}

/** Код из вставленной ссылки «…/invite/CODE» или сам код; пусто — null */
export function parseInviteCode(input: string): string | null {
  const value = input.trim()
  if (value === '') {
    return null
  }
  const match = /\/invite\/([^/?#\s]+)/.exec(value)
  return match?.[1] ?? value
}
