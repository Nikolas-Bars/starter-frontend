<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { callLinkUrl, callLinksApi } from '@/api/callLinks'
import ShareLinkCard from '@/components/ShareLinkCard.vue'
import { t } from '@/i18n'
import type { CallLink } from '@/types/api'

/** Своя ссылка для звонка: по ней позвонят без регистрации */
const link = ref<CallLink | null>(null)
const error = ref('')
const rotating = ref(false)

const url = computed(() => (link.value === null ? null : callLinkUrl(link.value.code)))

onMounted(async () => {
  try {
    link.value = await callLinksApi.own()
  } catch {
    error.value = t('callLinks.loadFailed')
  }
})

async function rotate(): Promise<void> {
  if (!window.confirm(t('callLinks.rotateConfirm'))) {
    return
  }
  rotating.value = true
  error.value = ''
  try {
    link.value = await callLinksApi.rotate()
  } catch {
    error.value = t('callLinks.rotateFailed')
  } finally {
    rotating.value = false
  }
}
</script>

<template>
  <ShareLinkCard
    :title="t('callLinks.title')"
    :hint="t('callLinks.hint')"
    :url-label="t('callLinks.urlLabel')"
    :url="url"
    :error="error"
    :rotating="rotating"
    :share-title="t('callLinks.shareTitle')"
    @rotate="rotate()"
  />
</template>
