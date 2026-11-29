<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { latestAppRelease } from '@/api/appRelease'
import BaseIcon from '@/components/ui/BaseIcon.vue'
import { t } from '@/i18n'
import type { AppRelease } from '@/types/api'

/** Ссылка на APK для Android; если файла нет (локально) — ничего не показываем */
const release = ref<AppRelease | null>(null)

onMounted(async () => {
  release.value = await latestAppRelease()
})
</script>

<template>
  <a v-if="release" :href="release.url" class="app-download" download>
    <BaseIcon name="download" />
    {{ t('app.download', { version: release.versionName }) }}
  </a>
</template>

<style scoped>
.app-download {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  font-weight: 500;
  text-decoration: none;
}

.app-download:hover {
  text-decoration: underline;
}
</style>
