<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { ApiError } from '@/api/http'
import { invitesApi } from '@/api/invites'
import AppDownloadLink from '@/components/AppDownloadLink.vue'
import RegisterForm from '@/components/auth/RegisterForm.vue'
import BaseCard from '@/components/ui/BaseCard.vue'
import FormAlert from '@/components/ui/FormAlert.vue'
import { t } from '@/i18n'
import type { Invite } from '@/types/api'

const route = useRoute()
const router = useRouter()

/** Пришли по ссылке /invite/{code}: проверяем её и показываем, кто зовёт */
const code = computed(() => (typeof route.params.code === 'string' ? route.params.code : null))
const invite = ref<Invite | null>(null)
const inviteError = ref('')

onMounted(async () => {
  if (code.value === null) {
    return
  }
  try {
    invite.value = await invitesApi.show(code.value)
  } catch (error) {
    // Только «ссылки нет»: при сбое сети или лимите запросов код из адреса всё равно отправим
    if (error instanceof ApiError && error.status === 404) {
      inviteError.value = t('auth.inviteBroken')
    }
  }
})

const subtitle = computed(() =>
  invite.value === null
    ? t('auth.registerByInvite')
    : t('auth.invitedBy', { name: invite.value.inviter.name }),
)
</script>

<template>
  <BaseCard :title="t('auth.registerTitle')" :subtitle="subtitle">
    <FormAlert :message="inviteError" />
    <RegisterForm
      :invite-code="inviteError === '' ? code : null"
      @success="router.replace({ name: 'chats' })"
    />
    <template #footer>
      <div class="register__footer">
        <span>
          {{ t('auth.haveAccount') }}
          <RouterLink :to="{ name: 'login' }">{{ t('auth.loginLink') }}</RouterLink>
        </span>
        <AppDownloadLink />
      </div>
    </template>
  </BaseCard>
</template>

<style scoped>
.register__footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
}
</style>
