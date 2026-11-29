<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { inviteUrl, invitesApi } from '@/api/invites'
import ShareLinkCard from '@/components/ShareLinkCard.vue'
import { t } from '@/i18n'
import type { InviteLink } from '@/types/api'

/** Своя ссылка-приглашение: зарегистрироваться можно только по ней */
const link = ref<InviteLink | null>(null)
const error = ref('')
const rotating = ref(false)

const url = computed(() => (link.value === null ? null : inviteUrl(link.value.code)))

onMounted(async () => {
  try {
    link.value = await invitesApi.own()
  } catch {
    error.value = t('invites.loadFailed')
  }
})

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
  <ShareLinkCard
    :title="t('invites.title')"
    :hint="t('invites.hint')"
    :url-label="t('invites.urlLabel')"
    :url="url"
    :error="error"
    :rotating="rotating"
    :share-title="t('invites.shareTitle')"
    :share-text="t('invites.shareText')"
    @rotate="rotate()"
  />
</template>
