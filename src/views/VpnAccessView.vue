<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'

import { ApiError } from '@/api/http'
import { usersApi } from '@/api/users'
import { vpnApi } from '@/api/vpn'
import BaseAvatar from '@/components/ui/BaseAvatar.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseCard from '@/components/ui/BaseCard.vue'
import BaseIcon from '@/components/ui/BaseIcon.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import FormAlert from '@/components/ui/FormAlert.vue'
import { t } from '@/i18n'
import type { User, VpnAccess } from '@/types/api'
import { formatDateTime } from '@/utils/format'

/** Поиск ждёт паузы в наборе, чтобы не дёргать API на каждую букву */
const SEARCH_DELAY_MS = 300

const grants = ref<VpnAccess[]>([])
const loading = ref(true)
const error = ref('')
/** id пользователей, по которым идёт запрос «выдать» или «забрать» */
const busy = ref(new Set<number>())

const search = ref('')
const results = ref<User[]>([])
const searching = ref(false)
const searchError = ref('')
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchRequest = 0

const grantedIds = computed(() => new Set(grants.value.map((grant) => grant.user.id)))

function errorText(caught: unknown, fallback: string): string {
  return caught instanceof ApiError ? caught.message : fallback
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    grants.value = await vpnApi.listAccess()
  } catch (caught) {
    error.value = errorText(caught, t('vpnAccess.loadFailed'))
  } finally {
    loading.value = false
  }
}

/** После выдачи или отзыва список берём с сервера: там же дата выдачи */
async function change(user: User, allowed: boolean): Promise<void> {
  if (busy.value.has(user.id)) {
    return
  }
  if (!allowed && !window.confirm(t('vpnAccess.revokeConfirm', { name: user.name }))) {
    return
  }
  busy.value.add(user.id)
  error.value = ''
  try {
    await (allowed ? vpnApi.grant(user.id) : vpnApi.revoke(user.id))
    grants.value = await vpnApi.listAccess()
  } catch (caught) {
    error.value = errorText(caught, t('vpnAccess.changeFailed'))
  } finally {
    busy.value.delete(user.id)
  }
}

async function runSearch(value: string): Promise<void> {
  const current = ++searchRequest
  searching.value = true
  searchError.value = ''
  try {
    const page = await usersApi.list(value)
    if (current === searchRequest) {
      results.value = page.items.filter((user) => !user.is_guest)
    }
  } catch {
    if (current === searchRequest) {
      searchError.value = t('vpnAccess.searchFailed')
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
  <BaseCard :title="t('vpnAccess.title')" :subtitle="t('vpnAccess.subtitle')">
    <section class="vpn-access__section">
      <BaseInput v-model="search" :label="t('vpnAccess.searchLabel')" autocomplete="off" />
      <p v-if="searching" class="vpn-access__hint" role="status">{{ t('common.loading') }}</p>
      <FormAlert :message="searchError" />
      <p
        v-if="
          !searching &&
          !searchError &&
          search.trim().replace(/^@/, '') !== '' &&
          results.length === 0
        "
        class="vpn-access__hint"
      >
        {{ t('common.nobodyFound') }}
      </p>
      <ul v-if="results.length > 0" class="vpn-access__list" data-test="search-results">
        <li v-for="user in results" :key="user.id" class="vpn-access__row">
          <BaseAvatar :name="user.name" :src="user.avatar_url" />
          <div class="vpn-access__who">
            <span class="vpn-access__name">{{ user.name }}</span>
            <span v-if="user.username" class="vpn-access__meta">@{{ user.username }}</span>
          </div>
          <span v-if="grantedIds.has(user.id)" class="vpn-access__has">
            <BaseIcon name="check" />
            {{ t('vpnAccess.hasAccess') }}
          </span>
          <BaseButton
            v-else
            variant="ghost"
            icon="plus"
            :loading="busy.has(user.id)"
            @click="change(user, true)"
          >
            {{ t('vpnAccess.grant') }}
          </BaseButton>
        </li>
      </ul>
    </section>

    <section class="vpn-access__section">
      <h2 class="vpn-access__heading">{{ t('vpnAccess.grantedTitle') }}</h2>
      <FormAlert :message="error" />
      <p v-if="loading" class="vpn-access__hint" role="status">{{ t('common.loading') }}</p>
      <p v-else-if="grants.length === 0 && !error" class="vpn-access__hint">
        {{ t('vpnAccess.empty') }}
      </p>
      <ul v-else class="vpn-access__list" data-test="grants">
        <li v-for="grant in grants" :key="grant.user.id" class="vpn-access__row">
          <BaseAvatar :name="grant.user.name" :src="grant.user.avatar_url" />
          <div class="vpn-access__who">
            <span class="vpn-access__name">{{ grant.user.name }}</span>
            <span class="vpn-access__meta">
              <template v-if="grant.user.username">@{{ grant.user.username }} · </template>
              <template v-if="grant.granted_at">
                {{ t('vpnAccess.grantedAt', { date: formatDateTime(grant.granted_at) }) }}
              </template>
            </span>
          </div>
          <BaseButton
            variant="ghost"
            :loading="busy.has(grant.user.id)"
            @click="change(grant.user, false)"
          >
            {{ t('vpnAccess.revoke') }}
          </BaseButton>
        </li>
      </ul>
    </section>

    <template #footer>
      <RouterLink :to="{ name: 'profile' }" class="vpn-access__back">
        <BaseIcon name="arrow-left" />
        {{ t('vpnAccess.toProfile') }}
      </RouterLink>
    </template>
  </BaseCard>
</template>

<style scoped>
.vpn-access__section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.vpn-access__section + .vpn-access__section {
  margin-top: 1.5rem;
}

.vpn-access__heading {
  margin: 0;
  font-size: 1rem;
}

.vpn-access__hint {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-text-muted);
}

.vpn-access__list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.vpn-access__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 0;
}

.vpn-access__who {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.vpn-access__name {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vpn-access__meta {
  font-size: 0.8125rem;
  color: var(--color-text-muted);
}

.vpn-access__has {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.875rem;
  color: var(--color-success);
}

.vpn-access__back {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  text-decoration: none;
}

.vpn-access__back:hover {
  text-decoration: underline;
}
</style>
