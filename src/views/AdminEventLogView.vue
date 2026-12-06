<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import { adminApi } from '@/api/admin'
import { ApiError } from '@/api/http'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseCard from '@/components/ui/BaseCard.vue'
import BaseIcon from '@/components/ui/BaseIcon.vue'
import FormAlert from '@/components/ui/FormAlert.vue'
import { t, type MessageKey } from '@/i18n'
import type { EventLog, EventLogDevice, EventLogSource } from '@/types/api'
import { formatEventTime, summarizeEvent } from '@/utils/eventLog'
import { formatDateTime } from '@/utils/format'

const PAGE_SIZE = 100

const SOURCES: (EventLogSource | null)[] = [null, 'server', 'socket', 'android', 'ios', 'web']

const route = useRoute()

/** null — общий журнал всех пользователей */
const userId = computed(() => (route.params.id ? Number(route.params.id) : null))
/** Имя приходит в ссылке со страницы администрирования: отдельного запроса за пользователем нет */
const userName = computed(() => {
  const name = route.query.name
  return typeof name === 'string' && name !== '' ? name : null
})
const subtitle = computed(() =>
  userId.value === null
    ? t('eventLog.subtitleAll')
    : t('eventLog.subtitleUser', {
        name: userName.value ?? t('eventLog.userFallback', { id: userId.value }),
      }),
)

const items = ref<EventLog[]>([])
const devices = ref<EventLogDevice[]>([])
const hasMore = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const expanded = ref(new Set<number>())

const source = ref<EventLogSource | null>(null)
const deviceId = ref<string | null>(null)
const problemsOnly = ref(false)
const hideRequests = ref(false)

let request = 0

function sourceLabel(value: EventLogSource | null): string {
  return t(`eventLog.sources.${value ?? 'all'}` as MessageKey)
}

function deviceLabel(device: EventLogDevice): string {
  const platform = device.platform
    ? sourceLabel(device.platform as EventLogSource)
    : device.device_id.slice(0, 8)
  return [platform, device.app_version].filter(Boolean).join(' ')
}

async function fetchPage(beforeId: number | null) {
  return adminApi.eventLog({
    userId: userId.value,
    deviceId: deviceId.value,
    source: source.value,
    problemsOnly: problemsOnly.value,
    hideRequests: hideRequests.value,
    beforeId,
    limit: PAGE_SIZE,
  })
}

async function load(): Promise<void> {
  const current = ++request
  loading.value = true
  error.value = ''
  try {
    const page = await fetchPage(null)
    if (current !== request) {
      return
    }
    items.value = page.items
    hasMore.value = page.has_more
    expanded.value = new Set()
    // Устройства — только по пользователю и без фильтра по устройству (иначе список схлопнется)
    if (deviceId.value === null) {
      devices.value = page.devices
    }
  } catch (caught) {
    if (current === request) {
      error.value = caught instanceof ApiError ? caught.message : t('eventLog.loadFailed')
    }
  } finally {
    if (current === request) {
      loading.value = false
    }
  }
}

async function loadMore(): Promise<void> {
  const last = items.value[items.value.length - 1]
  if (last === undefined || loadingMore.value) {
    return
  }
  const current = request
  loadingMore.value = true
  error.value = ''
  try {
    const page = await fetchPage(last.id)
    if (current === request) {
      items.value = [...items.value, ...page.items]
      hasMore.value = page.has_more
    }
  } catch (caught) {
    if (current === request) {
      error.value = caught instanceof ApiError ? caught.message : t('eventLog.loadFailed')
    }
  } finally {
    loadingMore.value = false
  }
}

function toggle(id: number): void {
  const next = new Set(expanded.value)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
  }
  expanded.value = next
}

function selectDevice(id: string | null): void {
  deviceId.value = deviceId.value === id ? null : id
}

function contextJson(item: EventLog): string {
  return JSON.stringify(item.context, null, 2)
}

watch(userId, () => {
  deviceId.value = null
  devices.value = []
})

watch([userId, source, deviceId, problemsOnly, hideRequests], () => void load(), {
  immediate: true,
})
</script>

<template>
  <BaseCard class="event-log" :title="t('eventLog.title')" :subtitle="subtitle">
    <section v-if="userId !== null" class="event-log__section">
      <h2 class="event-log__heading">{{ t('eventLog.devices') }}</h2>
      <p v-if="devices.length === 0" class="event-log__hint">{{ t('eventLog.devicesEmpty') }}</p>
      <div v-else class="event-log__chips" data-test="devices">
        <button
          type="button"
          class="event-log__chip"
          :class="{ 'event-log__chip--active': deviceId === null }"
          @click="selectDevice(null)"
        >
          {{ t('eventLog.allDevices') }}
        </button>
        <button
          v-for="device in devices"
          :key="device.device_id"
          type="button"
          class="event-log__chip event-log__device"
          :class="{ 'event-log__chip--active': deviceId === device.device_id }"
          :title="device.device_id"
          @click="selectDevice(device.device_id)"
        >
          <span>{{ deviceLabel(device) }}</span>
          <span class="event-log__muted">
            {{ t('eventLog.lastSeen', { date: formatDateTime(device.last_seen_at) }) }}
          </span>
        </button>
      </div>
    </section>

    <section class="event-log__section event-log__filters">
      <div class="event-log__chips" role="group" :aria-label="t('eventLog.source')">
        <button
          v-for="value in SOURCES"
          :key="value ?? 'all'"
          type="button"
          class="event-log__chip"
          :class="{ 'event-log__chip--active': source === value }"
          :aria-pressed="source === value"
          @click="source = value"
        >
          {{ sourceLabel(value) }}
        </button>
      </div>
      <div class="event-log__toggles">
        <label class="event-log__toggle">
          <input v-model="problemsOnly" type="checkbox" data-test="problems-only" />
          {{ t('eventLog.problemsOnly') }}
        </label>
        <label class="event-log__toggle">
          <input v-model="hideRequests" type="checkbox" data-test="hide-requests" />
          {{ t('eventLog.hideRequests') }}
        </label>
        <BaseButton variant="ghost" :loading="loading" @click="load()">
          {{ t('eventLog.refresh') }}
        </BaseButton>
      </div>
    </section>

    <FormAlert :message="error" />
    <p v-if="loading && items.length === 0" class="event-log__hint" role="status">
      {{ t('common.loading') }}
    </p>
    <p v-else-if="!loading && !error && items.length === 0" class="event-log__hint">
      {{ t('eventLog.empty') }}
    </p>

    <ol v-if="items.length > 0" class="event-log__list" data-test="events">
      <li
        v-for="item in items"
        :key="item.id"
        class="event-log__item"
        :class="`event-log__item--${item.level}`"
      >
        <button
          type="button"
          class="event-log__row"
          :aria-expanded="expanded.has(item.id)"
          @click="toggle(item.id)"
        >
          <span class="event-log__line">
            <time class="event-log__time" :datetime="item.occurred_at">
              {{ formatEventTime(item.occurred_at) }}
            </time>
            <span class="event-log__badge" :class="`event-log__badge--${item.source}`">
              {{ sourceLabel(item.source) }}
            </span>
            <span class="event-log__event">{{ item.event }}</span>
          </span>
          <span class="event-log__summary" data-test="summary">{{ summarizeEvent(item) }}</span>
        </button>
        <div v-if="expanded.has(item.id)" class="event-log__details">
          <dl class="event-log__meta">
            <template v-if="item.user_id !== null">
              <dt>{{ t('eventLog.fields.user') }}</dt>
              <dd>
                <RouterLink
                  v-if="item.user_id !== userId"
                  :to="{ name: 'admin-user-events', params: { id: item.user_id } }"
                >
                  {{ t('eventLog.userLink', { id: item.user_id }) }}
                </RouterLink>
                <template v-else>#{{ item.user_id }}</template>
              </dd>
            </template>
            <template v-if="item.device_id">
              <dt>{{ t('eventLog.fields.device') }}</dt>
              <dd class="event-log__mono">{{ item.device_id }}</dd>
            </template>
            <template v-if="item.app_version">
              <dt>{{ t('eventLog.fields.version') }}</dt>
              <dd>{{ item.app_version }}</dd>
            </template>
            <template v-if="item.ip">
              <dt>{{ t('eventLog.fields.ip') }}</dt>
              <dd class="event-log__mono">{{ item.ip }}</dd>
            </template>
            <template v-if="item.token_id !== null">
              <dt>{{ t('eventLog.fields.token') }}</dt>
              <dd>#{{ item.token_id }}</dd>
            </template>
          </dl>
          <pre class="event-log__json">{{ contextJson(item) }}</pre>
        </div>
      </li>
    </ol>

    <BaseButton
      v-if="hasMore"
      variant="ghost"
      class="event-log__more"
      :loading="loadingMore"
      data-test="load-more"
      @click="loadMore()"
    >
      {{ t('common.showMore') }}
    </BaseButton>

    <template #footer>
      <RouterLink :to="{ name: 'admin' }" class="event-log__back">
        <BaseIcon name="arrow-left" />
        {{ t('eventLog.back') }}
      </RouterLink>
    </template>
  </BaseCard>
</template>

<style scoped>
.event-log {
  max-width: 60rem;
}

.event-log__section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-bottom: 1rem;
}

.event-log__heading {
  margin: 0;
  font-size: 1rem;
}

.event-log__hint {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-text-muted);
}

.event-log__muted {
  font-size: 0.75rem;
  color: var(--color-text-muted);
}

.event-log__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}

.event-log__chip {
  padding: 0.375rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}

.event-log__chip:hover {
  background: var(--color-surface-muted);
}

.event-log__chip--active,
.event-log__chip--active:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-accent-text);
}

.event-log__device {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  border-radius: var(--radius);
  text-align: left;
}

.event-log__toggles {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem 1.25rem;
}

.event-log__toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
  accent-color: var(--color-primary);
}

.event-log__list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--color-border);
}

.event-log__item {
  border-bottom: 1px solid var(--color-border);
  border-left: 3px solid transparent;
}

.event-log__item--warn {
  border-left-color: var(--color-warning);
  background: var(--color-warning-soft);
}

.event-log__item--error {
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
}

.event-log__row {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  width: 100%;
  padding: 0.5rem 0.625rem;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.event-log__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem 0.5rem;
  font-size: 0.8125rem;
}

.event-log__time {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.event-log__badge {
  padding: 0 0.375rem;
  border-radius: 999px;
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: 0.75rem;
  font-weight: 500;
}

.event-log__badge--server,
.event-log__badge--socket {
  background: var(--color-primary-soft);
  color: var(--color-accent-text);
}

.event-log__badge--android,
.event-log__badge--ios,
.event-log__badge--web {
  background: var(--color-success-soft);
  color: var(--color-text);
}

.event-log__event {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-weight: 600;
}

.event-log__item--warn .event-log__event {
  color: var(--color-warning-text);
}

.event-log__item--error .event-log__event {
  color: var(--color-danger-text);
}

.event-log__summary {
  font-size: 0.9375rem;
  overflow-wrap: anywhere;
}

.event-log__details {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0 0.625rem 0.75rem;
}

.event-log__meta {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.125rem 0.75rem;
  margin: 0;
  font-size: 0.8125rem;
}

.event-log__meta dt {
  color: var(--color-text-muted);
}

.event-log__meta dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.event-log__mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.event-log__json {
  margin: 0;
  padding: 0.5rem 0.625rem;
  overflow-x: auto;
  border-radius: var(--radius);
  background: var(--color-surface-muted);
  font-size: 0.75rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.event-log__more {
  width: 100%;
  margin-top: 0.75rem;
}

.event-log__back {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  text-decoration: none;
}

.event-log__back:hover {
  text-decoration: underline;
}

@media (max-width: 40rem) {
  .event-log__row,
  .event-log__details {
    padding-inline: 0.5rem;
  }

  .event-log__meta {
    grid-template-columns: 1fr;
  }

  .event-log__meta dd {
    margin-bottom: 0.25rem;
  }
}
</style>
