<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import { inviteUrl, invitesApi } from '@/api/invites'
import BaseButton from '@/components/ui/BaseButton.vue'
import FormAlert from '@/components/ui/FormAlert.vue'
import { t } from '@/i18n'
import type { InviteLink } from '@/types/api'

const COPIED_MS = 2000

const link = ref<InviteLink | null>(null)
const error = ref('')
const rotating = ref(false)
const copied = ref(false)

const url = computed(() => (link.value === null ? '' : inviteUrl(link.value.code)))
const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

let copiedTimer: ReturnType<typeof setTimeout> | null = null

onMounted(async () => {
  try {
    link.value = await invitesApi.own()
  } catch {
    error.value = t('invites.loadFailed')
  }
})

onBeforeUnmount(() => {
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
  }
})

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(url.value)
  } catch {
    error.value = t('invites.copyFailed')
    return
  }
  copied.value = true
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
  }
  copiedTimer = setTimeout(() => (copied.value = false), COPIED_MS)
}

async function share(): Promise<void> {
  // Пользователь закрыл системное меню «Поделиться» — это не ошибка
  await navigator
    .share({ title: t('invites.shareTitle'), text: t('invites.shareText'), url: url.value })
    .catch(() => undefined)
}

async function rotate(): Promise<void> {
  if (!window.confirm(t('invites.rotateConfirm'))) {
    return
  }
  rotating.value = true
  error.value = ''
  try {
    link.value = await invitesApi.rotate()
  } catch {
    error.value = t('invites.rotateFailed')
  } finally {
    rotating.value = false
  }
}
</script>

<template>
  <section class="invite" aria-labelledby="invite-title">
    <div>
      <h2 id="invite-title" class="invite__title">{{ t('invites.title') }}</h2>
      <p class="invite__hint">{{ t('invites.hint') }}</p>
    </div>

    <FormAlert :message="error" />

    <template v-if="link">
      <p class="invite__url" tabindex="0" :aria-label="t('invites.urlLabel')">{{ url }}</p>
      <div class="invite__actions">
        <BaseButton v-if="canShare" icon="share" @click="share()">
          {{ t('invites.share') }}
        </BaseButton>
        <BaseButton :variant="canShare ? 'ghost' : 'primary'" icon="copy" @click="copy()">
          {{ t(copied ? 'invites.copied' : 'invites.copy') }}
        </BaseButton>
        <BaseButton variant="ghost" :loading="rotating" @click="rotate()">
          {{ t('invites.rotate') }}
        </BaseButton>
      </div>
      <p class="visually-hidden" role="status">{{ copied ? t('invites.copiedStatus') : '' }}</p>
    </template>
  </section>
</template>

<style scoped>
.invite {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.invite__title {
  margin: 0;
  font-size: 1rem;
}

.invite__hint {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-text-muted);
}

.invite__url {
  margin: 0;
  overflow-wrap: anywhere;
  user-select: all;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.875rem;
}

.invite__url:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px var(--color-primary-soft);
}

.invite__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
