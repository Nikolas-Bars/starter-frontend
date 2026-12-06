import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

import { setLocale } from '@/i18n/locale'
import type { EventLog, EventLogPage } from '@/types/api'
import AdminEventLogView from '@/views/AdminEventLogView.vue'
import { mockFetchOnce } from './helpers'

function row(id: number, context: Record<string, unknown>): EventLog {
  return {
    id,
    occurred_at: '2026-12-05T18:40:12.345Z',
    source: 'server',
    event: 'http',
    level: 'warn',
    user_id: 2,
    device_id: 'device-abc-123',
    token_id: 7,
    app_version: '0.2.4',
    ip: '203.0.113.7',
    context,
  }
}

function ok(data: EventLogPage) {
  return { status: 'success', message: 'ok', errors: {}, data }
}

async function mountView(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/admin', name: 'admin', component: { template: '<div />' } },
      { path: '/admin/events', name: 'admin-events', component: AdminEventLogView },
      { path: '/admin/users/:id/events', name: 'admin-user-events', component: AdminEventLogView },
    ],
  })
  await router.push(path)
  const wrapper = mount(AdminEventLogView, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

function url(fetchMock: ReturnType<typeof mockFetchOnce>, index: number): string {
  return String(fetchMock.mock.calls[index]?.[0]).replace(/^.*\/api\//, '')
}

describe('AdminEventLogView', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setActivePinia(createPinia())
    setLocale('ru')
  })

  it('показывает устройства и ленту пользователя, догружает старые и фильтрует', async () => {
    const http401 = { method: 'GET', path: '/api/auth/me', status: 401, ms: 12 }
    const fetchMock = mockFetchOnce(
      200,
      ok({
        items: [row(10, { ...http401, auth: { reason: 'token_expired' } })],
        has_more: true,
        devices: [
          {
            device_id: 'device-abc-123',
            platform: 'android',
            app_version: '0.2.4',
            last_seen_at: '2026-12-05T18:40:12.345Z',
          },
        ],
      }),
    )
    const wrapper = await mountView('/admin/users/2/events?name=Мама')

    expect(url(fetchMock, 0)).toBe('admin/event-log?user_id=2&limit=100')
    expect(wrapper.text()).toContain('Мама')
    expect(wrapper.find('[data-test="devices"]').text()).toContain('Android 0.2.4')
    expect(wrapper.find('[data-test="summary"]').text()).toBe(
      'GET /api/auth/me → 401 (токен истёк) · 12 мс',
    )

    mockFetchOnce(200, ok({ items: [row(9, http401)], has_more: false, devices: [] }))
    await wrapper.find('[data-test="load-more"]').trigger('click')
    await flushPromises()

    expect(url(fetchMock, 1)).toBe('admin/event-log?user_id=2&before_id=10&limit=100')
    expect(wrapper.findAll('[data-test="events"] li')).toHaveLength(2)
    expect(wrapper.find('[data-test="load-more"]').exists()).toBe(false)

    mockFetchOnce(200, ok({ items: [], has_more: false, devices: [] }))
    await wrapper.find('[data-test="problems-only"]').setValue(true)
    await flushPromises()

    expect(url(fetchMock, 2)).toBe('admin/event-log?user_id=2&problems_only=1&limit=100')
    expect(wrapper.text()).toContain('Событий нет.')
  })

  it('общий журнал — без пользователя и без устройств; строка раскрывается', async () => {
    const fetchMock = mockFetchOnce(
      200,
      ok({
        items: [row(5, { method: 'GET', path: '/api/chats', status: 500, ms: 3 })],
        has_more: false,
        devices: [],
      }),
    )
    const wrapper = await mountView('/admin/events')

    expect(url(fetchMock, 0)).toBe('admin/event-log?limit=100')
    expect(wrapper.find('[data-test="devices"]').exists()).toBe(false)

    await wrapper.find('[data-test="events"] button').trigger('click')
    expect(wrapper.find('.event-log__json').text()).toContain('"status": 500')
    expect(wrapper.text()).toContain('203.0.113.7')
  })
})
