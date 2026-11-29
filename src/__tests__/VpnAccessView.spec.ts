import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

import { setLocale } from '@/i18n/locale'
import type { User, VpnAccess } from '@/types/api'
import VpnAccessView from '@/views/VpnAccessView.vue'
import { authTokenResponse, mockFetchOnce } from './helpers'

const base: User = { ...authTokenResponse.data.user, avatar_url: null, email: null }
const mama: User = { ...base, id: 2, name: 'Мама', username: 'mama' }
const papa: User = { ...base, id: 3, name: 'Папа', username: 'papa' }

function ok(data: unknown) {
  return { status: 'success', message: 'ok', errors: {}, data }
}

function grants(...users: User[]): VpnAccess[] {
  return users.map((user) => ({ user, granted_at: '2026-11-28T04:21:00+00:00' }))
}

function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/profile', name: 'profile', component: { template: '<div />' } }],
  })
  return mount(VpnAccessView, { global: { plugins: [router] } })
}

function call(fetchMock: ReturnType<typeof mockFetchOnce>, index: number) {
  const [url, init] = fetchMock.mock.calls[index] ?? []
  return `${init?.method ?? 'GET'} ${String(url).replace(/^.*\/api\//, '')}`
}

describe('VpnAccessView', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setActivePinia(createPinia())
    setLocale('ru')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('показывает, кому выдан VPN, и забирает после подтверждения', async () => {
    const fetchMock = mockFetchOnce(200, ok(grants(mama, papa)))
    mockFetchOnce(200, ok(mama))
    mockFetchOnce(200, ok(grants(papa)))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('[data-test="grants"] li')
    expect(rows.map((row) => row.find('.vpn-access__name').text())).toEqual(['Мама', 'Папа'])
    expect(rows[0]?.text()).toContain('@mama')

    await rows[0]?.find('button').trigger('click')
    await flushPromises()

    expect(confirm).toHaveBeenCalledWith('Забрать VPN у «Мама»? В приложении он отключится.')
    expect(call(fetchMock, 1)).toBe('DELETE vpn/access/2')
    expect(call(fetchMock, 2)).toBe('GET vpn/access')
    expect(
      wrapper.findAll('[data-test="grants"] li .vpn-access__name').map((n) => n.text()),
    ).toEqual(['Папа'])
  })

  it('не забирает, если отменили подтверждение', async () => {
    const fetchMock = mockFetchOnce(200, ok(grants(mama)))
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-test="grants"] button').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('находит по нику и выдаёт; у кого уже есть — без кнопки', async () => {
    vi.useFakeTimers()
    const fetchMock = mockFetchOnce(200, ok(grants(mama)))
    mockFetchOnce(
      200,
      ok({ items: [mama, papa], meta: { current_page: 1, last_page: 1, per_page: 20, total: 2 } }),
    )
    mockFetchOnce(200, ok(papa))
    mockFetchOnce(200, ok(grants(mama, papa)))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('input').setValue('@pa')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    expect(call(fetchMock, 1)).toBe('GET users?page=1&search=%40pa')
    const results = wrapper.findAll('[data-test="search-results"] li')
    expect(results[0]?.text()).toContain('Уже есть')
    expect(results[0]?.find('button').exists()).toBe(false)

    await results[1]?.find('button').trigger('click')
    await flushPromises()

    expect(call(fetchMock, 2)).toBe('PUT vpn/access/3')
    expect(wrapper.findAll('[data-test="grants"] li')).toHaveLength(2)
    expect(wrapper.findAll('[data-test="search-results"] li')[1]?.text()).toContain('Уже есть')
  })

  it('показывает ошибку сервера', async () => {
    mockFetchOnce(403, {
      status: 'error',
      message: 'Это доступно только администратору.',
      data: null,
      errors: {},
    })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('Это доступно только администратору.')
  })
})
