<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

import BaseButton from '@/components/ui/BaseButton.vue'
import FormAlert from '@/components/ui/FormAlert.vue'
import { t } from '@/i18n'

/**
 * Своя ссылка, которую отправляют другим (для звонка, приглашение): показать, поделиться,
 * скопировать, выпустить новую. Загрузку и перевыпуск делает обёртка (`CallLinkCard`, `InviteLinkCard`)
 */
const props = defineProps<{
  title: string
  hint: string
  /** Подпись поля со ссылкой для экранных читалок */
  urlLabel: string
  /** null — ещё грузится или не загрузилась */
  url: string | null
  error: string
  rotating: boolean
  shareTitle: string
  shareText?: string
}>()
const emit = defineEmits<{ rotate: [] }>()

const COPIED_MS = 2000

const copied = ref(false)
const copyError = ref('')
const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
const titleId = `share-link-${Math.random().toString(36).slice(2)}`

let copiedTimer: ReturnType<typeof setTimeout> | null = null

onBeforeUnmount(() => {
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
  }
})

async function copy(): Promise<void> {
  if (props.url === null) {
    return
  }
  copyError.value = ''
  try {
    await navigator.clipboard.writeText(props.url)
  } catch {
    copyError.value = t('shareLink.copyFailed')
    return
  }
  copied.value = true
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
  }
  copiedTimer = setTimeout(() => (copied.value = false), COPIED_MS)
}

async function share(): Promise<void> {
  if (props.url === null) {
    return
  }
  // Пользователь закрыл системное меню «Поделиться» — это не ошибка
  await navigator
    .share({ title: props.shareTitle, text: props.shareText, url: props.url })
    .catch(() => undefined)
}
</script>

<template>
  <section class="share-link" :aria-labelledby="titleId">
    <div>
      <h2 :id="titleId" class="share-link__title">{{ title }}</h2>
      <p class="share-link__hint">{{ hint }}</p>
    </div>

    <FormAlert :message="error || copyError" />

    <template v-if="url !== null">
      <p class="share-link__url" tabindex="0" :aria-label="urlLabel">{{ url }}</p>
      <div class="share-link__actions">
        <BaseButton v-if="canShare" icon="share" @click="share()">
          {{ t('shareLink.share') }}
        </BaseButton>
        <BaseButton :variant="canShare ? 'ghost' : 'primary'" icon="copy" @click="copy()">
          {{ t(copied ? 'shareLink.copied' : 'shareLink.copy') }}
        </BaseButton>
        <BaseButton variant="ghost" :loading="rotating" @click="emit('rotate')">
          {{ t('shareLink.rotate') }}
        </BaseButton>
      </div>
      <p class="visually-hidden" role="status">{{ copied ? t('shareLink.copiedStatus') : '' }}</p>
    </template>
  </section>
</template>

<style scoped>
.share-link {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.share-link__title {
  margin: 0;
  font-size: 1rem;
}

.share-link__hint {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-text-muted);
}

.share-link__url {
  width: 100%;
  margin: 0;
  overflow-wrap: anywhere;
  user-select: all;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface-muted);
  color: var(--color-text);
  font: inherit;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.875rem;
}

.share-link__url:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px var(--color-primary-soft);
}

.share-link__actions {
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

@media (max-width: 40rem) {
  .share-link {
    padding: 1rem;
  }

  .share-link__actions > * {
    flex: 1 1 auto;
  }

  .share-link__url {
    font-size: 1rem;
  }
}
</style>
