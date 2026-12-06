import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

import { setLocale } from '@/i18n/locale'
import { useAuthStore } from '@/stores/auth'
import type { AdminUser, VpnAccess } from '@/types/api'
import AdminView from '@/views/AdminView.vue'
import { authTokenResponse, mockFetchOnce } from './helpers'

const base: AdminUser = {
  ...authTokenResponse.data.user,
  avatar_url: null,
  is_banned: false,
  invited_by: null,
}
const me: AdminUser = { ...base, id: 1, name: 'Николай', username: 'nikolay', is_root: true }
const mama: AdminUser = { ...base, id: 2, name: 'Мама', username: 'mama', email: 'mama@mail.test' }
const papa: AdminUser = { ...base, id: 3, name: 'Папа', username: null, email: 'papa@mail.test' }

function ok(data: unknown) {
  return { status: 'success', message: 'ok', errors: {}, data }
}

function grants(...users: AdminUser[]): VpnAccess[] {
  return users.map((user) => ({ user, granted_at: '2026-11-28T04:21:00+00:00' }))
}

function page(...users: AdminUser[]) {
  return {
    items: users,
    meta: { current_page: 1, last_page: 1, per_page: 20, total: users.length },
  }
}

/** Списки при загрузке и после каждого изменения: VPN, потом заблокированные */
function mockLists(vpn: VpnAccess[], banned: AdminUser[]) {
  mockFetchOnce(200, ok(vpn))
  return mockFetchOnce(200, ok(banned))
}

function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/profile', name: 'profile', component: { template: '<div />' } },
      { path: '/admin/events', name: 'admin-events', component: { template: '<div />' } },
      {
        path: '/admin/users/:id/events',
        name: 'admin-user-events',
        component: { template: '<div />' },
      },
    ],
  })
  return mount(AdminView, { global: { plugins: [router] } })
}

function call(fetchMock: ReturnType<typeof mockFetchOnce>, index: number) {
  const [url, init] = fetchMock.mock.calls[index] ?? []
  return `${init?.method ?? 'GET'} ${String(url).replace(/^.*\/api\//, '')}`
}

function names(wrapper: ReturnType<typeof mountView>, list: string) {
  return wrapper.findAll(`[data-test="${list}"] li .admin__name`).map((node) => node.text())
}

async function searchFor(wrapper: ReturnType<typeof mountView>, text: string) {
  await wrapper.find('input').setValue(text)
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
}

describe('AdminView', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setActivePinia(createPinia())
    setLocale('ru')
    useAuthStore().setUser({ ...me })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('показывает VPN и заблокированных с email; забирает VPN после подтверждения', async () => {
    const fetchMock = mockLists(grants(mama, me), [papa])
    mockFetchOnce(200, ok(mama))
    mockLists(grants(me), [papa])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = mountView()
    await flushPromises()

    expect(names(wrapper, 'grants')).toEqual(['Мама', 'Николай'])
    expect(wrapper.find('[data-test="grants"] li').text()).toContain('@mama · mama@mail.test')
    expect(names(wrapper, 'banned')).toEqual(['Папа'])
    expect(wrapper.find('[data-test="banned"] li').text()).toContain('papa@mail.test')

    await wrapper.find('[data-test="grants"] button').trigger('click')
    await flushPromises()

    expect(confirm).toHaveBeenCalledWith('Забрать VPN у «Мама»? В приложении он отключится.')
    expect(call(fetchMock, 2)).toBe('DELETE vpn/access/2')
    expect(names(wrapper, 'grants')).toEqual(['Николай'])
  })

  it('находит себя и выдаёт себе VPN; себя заблокировать нельзя', async () => {
    vi.useFakeTimers()
    const fetchMock = mockLists([], [])
    mockFetchOnce(200, ok(page(me)))
    mockFetchOnce(200, ok(me))
    mockLists(grants(me), [])
    const wrapper = mountView()
    await flushPromises()

    await searchFor(wrapper, 'nikol')

    expect(call(fetchMock, 2)).toBe('GET admin/users?page=1&search=nikol')
    const row = wrapper.find('[data-test="search-results"] li')
    expect(row.text()).toContain('вы')
    expect(row.find('[data-test="ban"]').exists()).toBe(false)

    await row.find('[data-test="vpn"]').trigger('click')
    await flushPromises()

    expect(call(fetchMock, 3)).toBe('PUT vpn/access/1')
    expect(names(wrapper, 'grants')).toEqual(['Николай'])
    expect(wrapper.find('[data-test="search-results"] [data-test="vpn"]').text()).toBe(
      'Забрать VPN',
    )
  })

  it('блокирует после подтверждения и разблокирует', async () => {
    vi.useFakeTimers()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const fetchMock = mockLists([], [])
    mockFetchOnce(200, ok(page(mama)))
    mockFetchOnce(200, ok({ ...mama, is_banned: true }))
    mockLists([], [{ ...mama, is_banned: true }])
    mockFetchOnce(200, ok(mama))
    mockLists([], [])
    const wrapper = mountView()
    await flushPromises()

    await searchFor(wrapper, 'mama@')
    await wrapper.find('[data-test="search-results"] [data-test="ban"]').trigger('click')
    await flushPromises()

    expect(confirm.mock.lastCall?.[0]).toContain('Заблокировать «Мама»?')
    expect(call(fetchMock, 3)).toBe('PUT admin/users/2/ban')
    expect(names(wrapper, 'banned')).toEqual(['Мама'])
    expect(wrapper.find('[data-test="search-results"] li').text()).toContain('заблокирован')

    await wrapper.find('[data-test="banned"] button').trigger('click')
    await flushPromises()

    expect(call(fetchMock, 6)).toBe('DELETE admin/users/2/ban')
    expect(wrapper.find('[data-test="banned"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Никто не заблокирован.')
  })

  it('не блокирует, если отменили подтверждение', async () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = mockLists([], [])
    mockFetchOnce(200, ok(page(mama)))
    const wrapper = mountView()
    await flushPromises()

    await searchFor(wrapper, 'mama')
    await wrapper.find('[data-test="ban"]').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('сбрасывает пароль и показывает временный один раз', async () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const fetchMock = mockLists([], [])
    mockFetchOnce(200, ok(page(mama)))
    mockFetchOnce(200, ok({ user: mama, password: 'Kx7m-Pq4t-9vWz' }))
    const wrapper = mountView()
    await flushPromises()

    await searchFor(wrapper, 'mama')
    await wrapper.find('[data-test="reset-password"]').trigger('click')
    await flushPromises()

    expect(call(fetchMock, 3)).toBe('POST admin/users/2/password')
    const box = wrapper.find('[data-test="temp-password"]')
    expect(box.text()).toContain('Временный пароль для «Мама»')
    expect(box.text()).toContain('Kx7m-Pq4t-9vWz')
  })

  it('себе и другому администратору — ни сброса пароля, ни блокировки', async () => {
    vi.useFakeTimers()
    const otherRoot: AdminUser = { ...mama, id: 4, name: 'Админ 2', is_root: true }
    mockLists([], [])
    mockFetchOnce(200, ok(page(me, otherRoot)))
    const wrapper = mountView()
    await flushPromises()

    await searchFor(wrapper, 'a')

    expect(wrapper.findAll('[data-test="search-results"] li')).toHaveLength(2)
    expect(wrapper.find('[data-test="reset-password"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="ban"]').exists()).toBe(false)
  })

  it('показывает ошибку сервера', async () => {
    mockFetchOnce(403, {
      status: 'error',
      message: 'Это доступно только администратору.',
      data: null,
      errors: {},
    })
    mockFetchOnce(403, { status: 'error', message: 'x', data: null, errors: {} })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('Это доступно только администратору.')
  })
})
