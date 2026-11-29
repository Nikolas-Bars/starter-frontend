<script setup lang="ts">
import { nextTick, reactive, ref } from 'vue'

import { usersApi } from '@/api/users'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import FormAlert from '@/components/ui/FormAlert.vue'
import { useFormSubmit } from '@/composables/useFormSubmit'
import { t } from '@/i18n'

/** Смена своего пароля (в том числе временного от администратора); другие устройства выходят */
const { loading, message, fieldErrors, fieldError, submit } = useFormSubmit()

const section = ref<HTMLElement | null>(null)
const open = ref(false)
const saved = ref(false)
const form = reactive({ current_password: '', password: '', password_confirmation: '' })

async function save(): Promise<void> {
  saved.value = false
  if (
    await submit(async () => {
      await usersApi.changePassword({ ...form })
    })
  ) {
    saved.value = true
    void close()
  }
}

/** Фокус — в первое поле: кнопка «Сменить пароль», на которой он был, исчезает */
async function show(): Promise<void> {
  open.value = true
  saved.value = false
  await nextTick()
  section.value?.querySelector('input')?.focus()
}

/** Набранное и ошибки не должны всплыть при следующем открытии; фокус — обратно на кнопку */
async function close(): Promise<void> {
  form.current_password = ''
  form.password = ''
  form.password_confirmation = ''
  message.value = ''
  fieldErrors.value = {}
  open.value = false
  await nextTick()
  section.value?.querySelector('button')?.focus()
}
</script>

<template>
  <section ref="section" class="password" aria-labelledby="password-title">
    <div class="password__head">
      <h2 id="password-title" class="password__title">{{ t('password.title') }}</h2>
      <BaseButton v-if="!open" variant="ghost" @click="show()">
        {{ t('password.open') }}
      </BaseButton>
    </div>
    <p v-if="saved" class="password__saved" role="status">{{ t('password.saved') }}</p>

    <form v-if="open" class="password__form" novalidate @submit.prevent="save">
      <FormAlert :message="message" />
      <BaseInput
        v-model="form.current_password"
        :label="t('password.current')"
        type="password"
        autocomplete="current-password"
        required
        :error="fieldError('current_password')"
      />
      <BaseInput
        v-model="form.password"
        :label="t('password.new')"
        type="password"
        autocomplete="new-password"
        required
        :error="fieldError('password')"
      />
      <BaseInput
        v-model="form.password_confirmation"
        :label="t('auth.passwordConfirmation')"
        type="password"
        autocomplete="new-password"
        required
      />
      <p class="password__hint">{{ t('password.hint') }}</p>
      <div class="password__actions">
        <BaseButton type="submit" :loading="loading">{{ t('password.save') }}</BaseButton>
        <BaseButton variant="ghost" :disabled="loading" @click="close()">
          {{ t('common.cancel') }}
        </BaseButton>
      </div>
    </form>
  </section>
</template>

<style scoped>
.password {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.password__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.password__title {
  margin: 0;
  font-size: 1rem;
}

.password__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.password__hint {
  margin: -0.5rem 0 0;
  font-size: 0.8125rem;
  color: var(--color-text-muted);
}

.password__saved {
  margin: 0;
  color: var(--color-success);
  font-weight: 500;
}

.password__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
</style>
