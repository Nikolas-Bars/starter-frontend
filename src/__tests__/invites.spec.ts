import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

import { parseInviteCode } from '@/api/invites'
import { setLocale } from '@/i18n/locale'
import RegisterView from '@/views/RegisterView.vue'
import { authTokenResponse, mockFetchOnce } from './helpers'

describe('parseInviteCode', () => {
  it('достаёт код из ссылки или берёт его как есть', () => {
    expect(parseInviteCode('https://call-yansburg.com/invite/aB3dE5fG7hJ9')).toBe('aB3dE5fG7hJ9')
    expect(parseInviteCode('  https://x.test/invite/abc?utm=1 ')).toBe('abc')
    expect(parseInviteCode('aB3dE5fG7hJ9')).toBe('aB3dE5fG7hJ9')
    expect(parseInviteCode('   ')).toBeNull()
  })
})

function mountAt(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/invite/:code', name: 'invite', component: RegisterView },
      { path: '/register', name: 'register', component: RegisterView },
      { path: '/login', name: 'login', component: { template: '<div />' } },
      { path: '/', name: 'chats', component: { template: '<div />' } },
    ],
  })
  void router.push(path)
  return router
    .isReady()
    .then(() => mount({ template: '<RouterView />' }, { global: { plugins: [router] } }))
}

async function fill(wrapper: Awaited<ReturnType<typeof mountAt>>) {
  const inputs = wrapper.findAll('input')
  const values: Record<string, string> = {
    name: 'Мама',
    username: 'mama',
    email: 'mama@example.com',
    'new-password': 'Password123',
  }
  for (const input of inputs) {
    const value = values[input.attributes('autocomplete') ?? '']
    if (value !== undefined) {
      await input.setValue(value)
    }
  }
}

function body(fetchMock: ReturnType<typeof mockFetchOnce>) {
  return JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body)) as Record<string, string>
}

describe('Регистрация по приглашению', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    setActivePinia(createPinia())
    setLocale('ru')
  })

  it('по ссылке показывает, кто зовёт, и отправляет её код', async () => {
    mockFetchOnce(404, { status: 'error', message: 'нет', data: null, errors: {} })
    const fetchMock = mockFetchOnce(200, {
      status: 'success',
      message: 'Приглашение.',
      errors: {},
      data: { code: 'aB3dE5fG7hJ9', inviter: { name: 'Николай' } },
    })
    mockFetchOnce(201, authTokenResponse)
    const wrapper = await mountAt('/invite/aB3dE5fG7hJ9')
    await flushPromises()

    expect(wrapper.text()).toContain('Вас приглашает Николай')
    expect(wrapper.text()).not.toContain('Ссылка-приглашение')

    await fill(wrapper)
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(body(fetchMock).invite_code).toBe('aB3dE5fG7hJ9')
  })

  it('если проверка ссылки не удалась не из-за неё (сеть, лимит), код из адреса всё равно уходит', async () => {
    mockFetchOnce(404, { status: 'error', message: 'нет', data: null, errors: {} })
    mockFetchOnce(429, {
      status: 'error',
      message: 'Слишком много запросов',
      data: null,
      errors: {},
    })
    const fetchMock = mockFetchOnce(201, authTokenResponse)
    const wrapper = await mountAt('/invite/aB3dE5fG7hJ9')
    await flushPromises()

    expect(wrapper.text()).not.toContain('не работает')
    expect(wrapper.text()).not.toContain('Ссылка-приглашение')

    await fill(wrapper)
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(body(fetchMock).invite_code).toBe('aB3dE5fG7hJ9')
  })

  it('без ссылки просит вставить её и берёт код из вставленного адреса', async () => {
    mockFetchOnce(404, { status: 'error', message: 'нет', data: null, errors: {} })
    const fetchMock = mockFetchOnce(201, authTokenResponse)
    const wrapper = await mountAt('/register')
    await flushPromises()

    await fill(wrapper)
    await wrapper.find('input[autocomplete="off"]').setValue('https://site.test/invite/xYz12345')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(body(fetchMock).invite_code).toBe('xYz12345')
  })
})
