import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import { authApi } from '@/api/auth'
import { callLinksApi } from '@/api/callLinks'
import { ApiError } from '@/api/http'
import { tokenStorage } from '@/api/tokenStorage'
import { isLocale, locale, setLocale } from '@/i18n/locale'
import { journal, type JournalData } from '@/journal/journal'
import type { AuthToken, LoginPayload, RegisterPayload, User } from '@/types/api'

/** По какой ссылке вошёл гость: на чужой ссылке его вход не годится */
const GUEST_LINK_KEY = 'guest_link_code'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const token = ref<string | null>(tokenStorage.get())
  const guestLinkCode = ref<string | null>(localStorage.getItem(GUEST_LINK_KEY))

  const isAuthenticated = computed(() => token.value !== null)
  const isGuest = computed(() => user.value?.is_guest === true)

  /** Язык интерфейса — из профиля: выбранный на одном устройстве действует на всех */
  function assignUser(value: User): void {
    user.value = value
    if (isLocale(value.locale) && value.locale !== locale.value) {
      setLocale(value.locale)
    }
  }

  function applyToken(auth: AuthToken): void {
    tokenStorage.set(auth.access_token)
    token.value = auth.access_token
    assignUser(auth.user)
  }

  function reset(): void {
    tokenStorage.clear()
    localStorage.removeItem(GUEST_LINK_KEY)
    token.value = null
    user.value = null
    guestLinkCode.value = null
  }

  /** Вход, регистрация, вход гостем — в журнал: успех с id пользователя, отказ с кодом ответа */
  async function signIn(event: string, request: () => Promise<AuthToken>): Promise<void> {
    let auth: AuthToken
    try {
      auth = await request()
    } catch (error) {
      journal.log(
        `${event}_failed`,
        { status: error instanceof ApiError ? error.status : null },
        'warn',
      )
      throw error
    }
    journal.log(event, { user_id: auth.user.id })
    applyToken(auth)
  }

  async function login(payload: LoginPayload): Promise<void> {
    await signIn('auth.login', () => authApi.login(payload))
  }

  async function register(payload: RegisterPayload): Promise<void> {
    await signIn('auth.register', () => authApi.register(payload))
  }

  /** Вход гостем по ссылке для звонка: позвонить можно только её владельцу */
  async function joinAsGuest(code: string, name: string): Promise<void> {
    await signIn('auth.guest_join', () => callLinksApi.join(code, { name }))
    localStorage.setItem(GUEST_LINK_KEY, code)
    guestLinkCode.value = code
  }

  /** Загружает пользователя по сохранённому токену; протухший токен сбрасывается. */
  async function fetchUser(): Promise<void> {
    if (!token.value || user.value) {
      return
    }

    try {
      const me = await authApi.me()
      assignUser(me)
      journal.log('auth.restore', { result: 'ok', user_id: me.id })
    } catch (error) {
      if (error instanceof ApiError && error.isUnauthorized) {
        journal.log('auth.restore', { result: 'unauthorized' }, 'warn')
        expire('http_401', { path: '/api/auth/me' })
        return
      }
      journal.log(
        'auth.restore',
        { result: 'error', status: error instanceof ApiError ? error.status : null },
        'warn',
      )
      throw error
    }
  }

  /** Профиль изменили на сервере — показываем новые имя, ник и язык */
  function setUser(updated: User): void {
    assignUser(updated)
  }

  /** reason — для журнала: user (кнопка «Выйти»), guest_left_link (гость ушёл со страницы ссылки) */
  async function logout(reason = 'user'): Promise<void> {
    journal.log('auth.logout', { reason })
    try {
      await authApi.logout()
    } finally {
      // Даже если бэкенд недоступен, локально пользователь должен выйти
      reset()
    }
  }

  /**
   * Сервер больше не принимает токен (заблокировали, истёк): выходим локально, без запроса.
   * reason и details — в журнал: из-за чего выкинуло (socket_unauthorized, http_401…)
   */
  function expire(reason: string, details: JournalData = {}): void {
    journal.log('auth.expired', { reason, ...details }, 'warn')
    reset()
    // Самое важное для разбора — отправляем сразу, не дожидаясь очередной отправки
    void journal.flush()
  }

  return {
    user,
    token,
    guestLinkCode,
    isAuthenticated,
    isGuest,
    login,
    register,
    joinAsGuest,
    fetchUser,
    setUser,
    logout,
    expire,
  }
})
