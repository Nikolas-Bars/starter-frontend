import { createRouter, createWebHistory } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

declare module 'vue-router' {
  interface RouteMeta {
    /** Только для авторизованных */
    requiresAuth?: boolean
    /** Только для гостей: вошедшего пользователя уводим на главную */
    guestOnly?: boolean
    /**
     * Сюда пускаем гостя по ссылке для звонка. С любой другой страницы его вход
     * сбрасывается: он нужен только для одного звонка
     */
    allowLinkGuest?: boolean
    /** Страница занимает всю высоту окна (мессенджер), а не карточку по центру */
    fill?: boolean
    /** Только администратору (`user.is_root`); остальных уводим на главную. Сервер проверяет сам */
    requiresRoot?: boolean
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'chats',
      component: () => import('@/views/ChatsView.vue'),
      meta: { requiresAuth: true, fill: true },
    },
    {
      path: '/chats/:id(\\d+)',
      name: 'chat',
      component: () => import('@/views/ChatsView.vue'),
      meta: { requiresAuth: true, fill: true },
    },
    {
      path: '/profile',
      name: 'profile',
      component: () => import('@/views/ProfileView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('@/views/AdminView.vue'),
      meta: { requiresAuth: true, requiresRoot: true },
    },
    {
      // Журнал событий: всех или одного пользователя (со всеми его устройствами)
      path: '/admin/events',
      name: 'admin-events',
      component: () => import('@/views/AdminEventLogView.vue'),
      meta: { requiresAuth: true, requiresRoot: true },
    },
    {
      path: '/admin/users/:id(\\d+)/events',
      name: 'admin-user-events',
      component: () => import('@/views/AdminEventLogView.vue'),
      meta: { requiresAuth: true, requiresRoot: true },
    },
    { path: '/vpn-access', redirect: '/admin' },
    {
      path: '/calls',
      name: 'calls',
      component: () => import('@/views/CallsView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { guestOnly: true },
    },
    {
      path: '/register',
      name: 'register',
      component: () => import('@/views/RegisterView.vue'),
      meta: { guestOnly: true },
    },
    {
      // Ссылка-приглашение: регистрация только по ней
      path: '/invite/:code',
      name: 'invite',
      component: () => import('@/views/RegisterView.vue'),
      meta: { guestOnly: true },
    },
    {
      path: '/c/:code',
      name: 'call-link',
      component: () => import('@/views/CallLinkView.vue'),
      meta: { allowLinkGuest: true },
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()

  await auth.fetchUser().catch(() => undefined)

  if (auth.isGuest && !to.meta.allowLinkGuest) {
    await auth.logout('guest_left_link')
  }

  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return { name: 'login', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } }
  }

  if (to.meta.requiresRoot && auth.user?.is_root !== true) {
    return { name: 'chats' }
  }

  if (to.meta.guestOnly && auth.isAuthenticated) {
    return { name: 'chats' }
  }

  return true
})

export default router
