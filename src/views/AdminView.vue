<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'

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
const router = useRouter()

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
/** Сколько всего нашлось (сервер отдаёт первые 20) и по какому запросу — «никого» только после ответа */
const searchTotal = ref(0)
const searchedFor = ref('')
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchRequest = 0
let reloadRequest = 0

const grantedIds = computed(() => new Set(grants.value.map((grant) => grant.user.id)))
const bannedIds = computed(() => new Set(banned.value.map((user) => user.id)))
const searchText = computed(() => search.value.trim().replace(/^@/, ''))

function errorText(caught: unknown, fallback: string): string {
  return caught instanceof ApiError ? caught.message : fallback
}

/** Администратора (и себя) нельзя заблокировать или сбросить ему пароль — сервер тоже не даст */
function isProtected(user: AdminUser): boolean {
  return user.is_root || user.id === auth.user?.id
}

/** Временный пароль после сброса: показываем один раз, администратор передаёт его человеку */
const tempPassword = ref<{ name: string; password: string } | null>(null)
const tempCopied = ref(false)

async function resetPassword(user: AdminUser): Promise<void> {
  if (busy.value.has(user.id) || !window.confirm(t('admin.resetConfirm', { name: user.name }))) {
    return
  }
  busy.value.add(user.id)
  error.value = ''
  try {
    const result = await adminApi.resetPassword(user.id)
    tempPassword.value = { name: user.name, password: result.password }
    tempCopied.value = false
  } catch (caught) {
    error.value = errorText(caught, t('admin.changeFailed'))
  } finally {
    busy.value.delete(user.id)
  }
}

async function copyTempPassword(): Promise<void> {
  if (tempPassword.value === null) {
    return
  }
  try {
    await navigator.clipboard.writeText(tempPassword.value.password)
    tempCopied.value = true
  } catch {
    error.value = t('admin.copyFailed')
  }
}

/** Журнал событий человека и его устройств: отдельная страница, ссылкой можно поделиться */
function openJournal(user: AdminUser): void {
  void router.push({
    name: 'admin-user-events',
    params: { id: user.id },
    query: { name: user.name },
  })
}

function meta(user: AdminUser): string {
  return [user.username && `@${user.username}`, user.email].filter(Boolean).join(' · ')
}

/** Изменения по разным людям идут параллельно: применяем только самый свежий ответ */
async function reload(): Promise<void> {
  const current = ++reloadRequest
  const [nextGrants, nextBanned] = await Promise.all([vpnApi.listAccess(), adminApi.banned()])
  if (current === reloadRequest) {
    grants.value = nextGrants
    banned.value = nextBanned
  }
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
  } catch (caught) {
    error.value = errorText(caught, t('admin.changeFailed'))
    busy.value.delete(user.id)
    return
  }
  try {
    await reload()
  } catch (caught) {
    // Изменение уже сохранено — не пугаем «не удалось», а просим обновить списки
    error.value = errorText(caught, t('admin.loadFailed'))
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
      searchTotal.value = page.meta.total
      searchedFor.value = value.trim().replace(/^@/, '')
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
      <div v-if="tempPassword" class="admin__temp" data-test="temp-password">
        <div role="status">
          <p class="admin__temp-text">
            {{ t('admin.tempPasswordFor', { name: tempPassword.name }) }}
          </p>
          <p class="admin__temp-password">{{ tempPassword.password }}</p>
        </div>
        <p class="admin__hint">{{ t('admin.tempPasswordHint') }}</p>
        <div class="admin__actions">
          <BaseButton icon="copy" @click="copyTempPassword()">
            {{ tempCopied ? t('admin.copied') : t('admin.copy') }}
          </BaseButton>
          <BaseButton variant="ghost" @click="tempPassword = null">{{
            t('common.hide')
          }}</BaseButton>
        </div>
      </div>
      <p
        v-if="!searching && !searchError && searchedFor === searchText && results.length === 0"
        class="admin__hint"
      >
        {{ t('common.nobodyFound') }}
      </p>
      <p v-if="searchTotal > results.length && results.length > 0" class="admin__hint">
        {{ t('admin.moreResults', { shown: results.length, total: searchTotal }) }}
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
            <span v-if="user.invited_by" class="admin__meta">
              {{ t('admin.invitedBy', { name: user.invited_by.name }) }}
            </span>
          </div>
          <div class="admin__actions">
            <BaseButton
              variant="ghost"
              :icon="grantedIds.has(user.id) ? 'check' : 'plus'"
              :loading="busy.has(user.id)"
              :aria-label="`${grantedIds.has(user.id) ? t('admin.vpnRevoke') : t('admin.vpnGrant')}: ${user.name}`"
              data-test="vpn"
              @click="toggleVpn(user)"
            >
              {{ grantedIds.has(user.id) ? t('admin.vpnRevoke') : t('admin.vpnGrant') }}
            </BaseButton>
            <BaseButton
              v-if="!isProtected(user)"
              variant="ghost"
              :disabled="busy.has(user.id)"
              :aria-label="`${bannedIds.has(user.id) ? t('admin.unban') : t('admin.ban')}: ${user.name}`"
              data-test="ban"
              @click="toggleBan(user)"
            >
              {{ bannedIds.has(user.id) ? t('admin.unban') : t('admin.ban') }}
            </BaseButton>
            <BaseButton
              v-if="!isProtected(user)"
              variant="ghost"
              :disabled="busy.has(user.id)"
              :aria-label="`${t('admin.resetPassword')}: ${user.name}`"
              data-test="reset-password"
              @click="resetPassword(user)"
            >
              {{ t('admin.resetPassword') }}
            </BaseButton>
            <BaseButton
              variant="ghost"
              icon="clock"
              :aria-label="`${t('eventLog.open')}: ${user.name}`"
              data-test="journal"
              @click="openJournal(user)"
            >
              {{ t('eventLog.open') }}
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
      <div class="admin__footer">
        <RouterLink :to="{ name: 'admin-events' }" class="admin__back" data-test="journal-all">
          <BaseIcon name="clock" />
          {{ t('eventLog.openAll') }}
        </RouterLink>
        <RouterLink :to="{ name: 'profile' }" class="admin__back">
          <BaseIcon name="arrow-left" />
          {{ t('admin.toProfile') }}
        </RouterLink>
      </div>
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

.admin__temp {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface-muted);
}

.admin__temp-text {
  margin: 0;
  font-weight: 500;
}

.admin__temp-password {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 1.25rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  user-select: all;
}

.admin__footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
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
