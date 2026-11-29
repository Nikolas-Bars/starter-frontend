<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { adminApi } from '@/api/admin'
import { ApiError } from '@/api/http'
import { vpnApi } from '@/api/vpn'
import BaseAvatar from '@/components/ui/BaseAvatar.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseCard from '@/components/ui/BaseCard.vue'
import BaseIcon from '@/components/ui/BaseIcon.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import FormAlert from '@/components/ui/FormAlert.vue'
import { t } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import type { AdminUser, VpnAccess } from '@/types/api'
import { formatDateTime } from '@/utils/format'

/** Поиск ждёт паузы в наборе, чтобы не дёргать API на каждую букву */
const SEARCH_DELAY_MS = 300

const auth = useAuthStore()

const grants = ref<VpnAccess[]>([])
const banned = ref<AdminUser[]>([])
const loading = ref(true)
const error = ref('')
/** id пользователей, по которым идёт запрос */
const busy = ref(new Set<number>())

const search = ref('')
const results = ref<AdminUser[]>([])
const searching = ref(false)
const searchError = ref('')
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchRequest = 0

const grantedIds = computed(() => new Set(grants.value.map((grant) => grant.user.id)))
const bannedIds = computed(() => new Set(banned.value.map((user) => user.id)))
const searchText = computed(() => search.value.trim().replace(/^@/, ''))

function errorText(caught: unknown, fallback: string): string {
  return caught instanceof ApiError ? caught.message : fallback
}

/** Администратора (и себя) заблокировать нельзя — сервер тоже не даст */
function canBan(user: AdminUser): boolean {
  return !user.is_root && user.id !== auth.user?.id
}

function meta(user: AdminUser): string {
  return [user.username && `@${user.username}`, user.email].filter(Boolean).join(' · ')
}

async function reload(): Promise<void> {
  const [nextGrants, nextBanned] = await Promise.all([vpnApi.listAccess(), adminApi.banned()])
  grants.value = nextGrants
  banned.value = nextBanned
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    await reload()
  } catch (caught) {
    error.value = errorText(caught, t('admin.loadFailed'))
  } finally {
    loading.value = false
  }
}

/** После любого изменения списки берём с сервера: там же даты и флаги */
async function change(
  user: AdminUser,
  request: () => Promise<unknown>,
  confirmText?: string,
): Promise<void> {
  if (busy.value.has(user.id) || (confirmText !== undefined && !window.confirm(confirmText))) {
    return
  }
  busy.value.add(user.id)
  error.value = ''
  try {
    await request()
    await reload()
  } catch (caught) {
    error.value = errorText(caught, t('admin.changeFailed'))
  } finally {
    busy.value.delete(user.id)
  }
}

function toggleVpn(user: AdminUser): void {
  if (grantedIds.value.has(user.id)) {
    void change(
      user,
      () => vpnApi.revoke(user.id),
      t('admin.vpnRevokeConfirm', { name: user.name }),
    )
  } else {
    void change(user, () => vpnApi.grant(user.id))
  }
}

function toggleBan(user: AdminUser): void {
  if (bannedIds.value.has(user.id)) {
    void change(user, () => adminApi.unban(user.id))
  } else {
    void change(user, () => adminApi.ban(user.id), t('admin.banConfirm', { name: user.name }))
  }
}

async function runSearch(value: string): Promise<void> {
  const current = ++searchRequest
  searching.value = true
  searchError.value = ''
  try {
    const page = await adminApi.searchUsers(value)
    if (current === searchRequest) {
      results.value = page.items
    }
  } catch {
    if (current === searchRequest) {
      searchError.value = t('admin.searchFailed')
    }
  } finally {
    if (current === searchRequest) {
      searching.value = false
    }
  }
}

watch(search, (value) => {
  clearTimeout(searchTimer)
  if (value.trim().replace(/^@/, '') === '') {
    searchRequest++
    results.value = []
    searching.value = false
    searchError.value = ''
    return
  }
  searchTimer = setTimeout(() => void runSearch(value), SEARCH_DELAY_MS)
})

onMounted(load)
onBeforeUnmount(() => clearTimeout(searchTimer))
</script>

<template>
  <BaseCard :title="t('admin.title')" :subtitle="t('admin.subtitle')">
    <section class="admin__section">
      <BaseInput v-model="search" :label="t('admin.searchLabel')" autocomplete="off" />
      <p v-if="searching" class="admin__hint" role="status">{{ t('common.loading') }}</p>
      <FormAlert :message="searchError" />
      <p
        v-if="!searching && !searchError && searchText !== '' && results.length === 0"
        class="admin__hint"
      >
        {{ t('common.nobodyFound') }}
      </p>
      <ul v-if="results.length > 0" class="admin__list" data-test="search-results">
        <li v-for="user in results" :key="user.id" class="admin__row admin__row--wrap">
          <BaseAvatar :name="user.name" :src="user.avatar_url" />
          <div class="admin__who">
            <span class="admin__name">
              {{ user.name }}
              <span v-if="user.id === auth.user?.id" class="admin__tag">{{ t('admin.you') }}</span>
              <span v-else-if="user.is_root" class="admin__tag">{{ t('admin.root') }}</span>
              <span v-if="bannedIds.has(user.id)" class="admin__tag admin__tag--danger">
                {{ t('admin.bannedTag') }}
              </span>
            </span>
            <span class="admin__meta">{{ meta(user) }}</span>
          </div>
          <div class="admin__actions">
            <BaseButton
              variant="ghost"
              :icon="grantedIds.has(user.id) ? 'check' : 'plus'"
              :loading="busy.has(user.id)"
              data-test="vpn"
              @click="toggleVpn(user)"
            >
              {{ grantedIds.has(user.id) ? t('admin.vpnRevoke') : t('admin.vpnGrant') }}
            </BaseButton>
            <BaseButton
              v-if="canBan(user)"
              variant="ghost"
              :disabled="busy.has(user.id)"
              data-test="ban"
              @click="toggleBan(user)"
            >
              {{ bannedIds.has(user.id) ? t('admin.unban') : t('admin.ban') }}
            </BaseButton>
          </div>
        </li>
      </ul>
    </section>

    <FormAlert :message="error" />
    <p v-if="loading" class="admin__hint" role="status">{{ t('common.loading') }}</p>

    <template v-else>
      <section class="admin__section">
        <h2 class="admin__heading">{{ t('admin.vpnTitle') }}</h2>
        <p v-if="grants.length === 0" class="admin__hint">{{ t('admin.vpnEmpty') }}</p>
        <ul v-else class="admin__list" data-test="grants">
          <li v-for="grant in grants" :key="grant.user.id" class="admin__row">
            <BaseAvatar :name="grant.user.name" :src="grant.user.avatar_url" />
            <div class="admin__who">
              <span class="admin__name">{{ grant.user.name }}</span>
              <span class="admin__meta">{{ meta(grant.user) }}</span>
              <span v-if="grant.granted_at" class="admin__meta">
                {{ t('admin.grantedAt', { date: formatDateTime(grant.granted_at) }) }}
              </span>
            </div>
            <BaseButton
              variant="ghost"
              :loading="busy.has(grant.user.id)"
              @click="toggleVpn(grant.user)"
            >
              {{ t('admin.vpnRevoke') }}
            </BaseButton>
          </li>
        </ul>
      </section>

      <section class="admin__section">
        <h2 class="admin__heading">{{ t('admin.bannedTitle') }}</h2>
        <p v-if="banned.length === 0" class="admin__hint">{{ t('admin.bannedEmpty') }}</p>
        <ul v-else class="admin__list" data-test="banned">
          <li v-for="user in banned" :key="user.id" class="admin__row">
            <BaseAvatar :name="user.name" :src="user.avatar_url" />
            <div class="admin__who">
              <span class="admin__name">{{ user.name }}</span>
              <span class="admin__meta">{{ meta(user) }}</span>
            </div>
            <BaseButton variant="ghost" :loading="busy.has(user.id)" @click="toggleBan(user)">
              {{ t('admin.unban') }}
            </BaseButton>
          </li>
        </ul>
      </section>
    </template>

    <template #footer>
      <RouterLink :to="{ name: 'profile' }" class="admin__back">
        <BaseIcon name="arrow-left" />
        {{ t('admin.toProfile') }}
      </RouterLink>
    </template>
  </BaseCard>
</template>

<style scoped>
.admin__section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.admin__section + .admin__section,
.admin__section + .alert,
.admin__section + .admin__hint {
  margin-top: 1.5rem;
}

.admin__heading {
  margin: 0;
  font-size: 1rem;
}

.admin__hint {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-text-muted);
}

.admin__list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.admin__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 0;
}

.admin__row--wrap {
  flex-wrap: wrap;
}

.admin__who {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.admin__name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
  font-weight: 500;
}

.admin__meta {
  font-size: 0.8125rem;
  color: var(--color-text-muted);
  /* email длинный и без пробелов — переносим где угодно, а не прячем */
  overflow-wrap: anywhere;
}

.admin__tag {
  padding: 0 0.375rem;
  border-radius: 999px;
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: 0.75rem;
  font-weight: 500;
}

.admin__tag--danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.admin__actions {
  display: flex;
  flex-basis: 100%;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.admin__back {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  text-decoration: none;
}

.admin__back:hover {
  text-decoration: underline;
}
</style>
