<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useNotify } from '../../composables/useNotify.js';
import * as usersApi from '../../lib/api/users.js';
import type { UserAccount } from '../../lib/api/types.js';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import { MIN_PASSWORD_LENGTH, usePasswordHint } from './passwordStrength.js';

/** Sets a new password for another user; their sessions end on the server. */
const props = defineProps<{ user: UserAccount | null }>();
const open = defineModel<boolean>('open', { default: false });
const { t } = useI18n();
const notify = useNotify();
const server = useServerError({}, () => ({ password: t('users.password') }));

const password = ref('');
const busy = ref(false);
const submitted = ref(false);
const { hint } = usePasswordHint(password);
const error = computed(() => (submitted.value && password.value.length < MIN_PASSWORD_LENGTH ? t('users.passwordTooShort', { min: MIN_PASSWORD_LENGTH }) : undefined));

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    password.value = '';
    submitted.value = false;
    server.clear();
  },
  { immediate: true },
);

async function submit() {
  submitted.value = true;
  if (error.value || !props.user) return;
  busy.value = true;
  server.clear();
  try {
    await usersApi.updateUser(props.user.id, { password: password.value });
    notify.success(t('users.passwordReset', { name: props.user.username }));
    open.value = false;
  } catch (e) {
    server.error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiFormDialog
    v-model:open="open"
    size="sm"
    :title="t('users.resetTitle', { name: user?.username ?? '' })"
    :description="t('users.resetDescription')"
    :dirty="password !== ''"
    :busy="busy"
    :error="server.general()"
    :submit-label="t('users.resetPassword')"
    @submit="submit"
  >
    <UiField :label="t('users.newPassword')" :hint="hint" :error="error" required>
      <UiInput v-model="password" type="password" maxlength="500" autocomplete="new-password" data-autofocus />
    </UiField>
  </UiFormDialog>
</template>
