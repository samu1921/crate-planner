<script setup lang="ts">
import { LOCALES, ROLES, type Locale, type Role } from '@crate-planner/domain';
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useNotify } from '../../composables/useNotify.js';
import * as usersApi from '../../lib/api/users.js';
import type { UserAccount } from '../../lib/api/types.js';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import { MIN_PASSWORD_LENGTH, usePasswordHint } from './passwordStrength.js';

/** Create (`user` null: username, password, role, language) or edit (role and language) an account. */
const props = defineProps<{ user: UserAccount | null; defaultLocale: Locale }>();
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ saved: [] }>();
const { t } = useI18n();
const notify = useNotify();
const server = useServerError({ usernameTaken: 'username', lastAdmin: 'role' }, () => ({ username: t('users.username'), password: t('users.password') }));

const form = reactive({ username: '', password: '', role: 'viewer' as Role, locale: 'de' as Locale });
const snapshot = ref('');
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);
const { hint: passwordHint } = usePasswordHint(() => form.password);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    form.username = props.user?.username ?? '';
    form.password = '';
    form.role = props.user?.role ?? 'viewer';
    form.locale = props.user?.locale ?? props.defaultLocale;
    snapshot.value = JSON.stringify(form);
    submitted.value = false;
    server.clear();
  },
  { immediate: true },
);

const roleOptions = computed(() => ROLES.map((value) => ({ value, label: t(`enums.role.${value}`) })));
const localeOptions = computed(() => LOCALES.map((value) => ({ value, label: t(`enums.locale.${value}`) })));

const usernameError = computed(() => {
  if (server.field('username')) return server.field('username');
  if (!submitted.value) return undefined;
  const name = form.username.trim();
  if (name.length < 2) return t('users.usernameTooShort');
  // The same character set the server accepts
  return /^[\p{L}\p{N}._@-]+$/u.test(name) ? undefined : t('users.usernameInvalid');
});
const passwordError = computed(() => (submitted.value && !props.user && form.password.length < MIN_PASSWORD_LENGTH ? t('users.passwordTooShort', { min: MIN_PASSWORD_LENGTH }) : undefined));

async function submit() {
  submitted.value = true;
  if (usernameError.value || passwordError.value) return;
  busy.value = true;
  server.clear();
  try {
    if (props.user) {
      await usersApi.updateUser(props.user.id, { role: form.role, locale: form.locale });
      notify.success(t('users.saved', { name: props.user.username }));
    } else {
      await usersApi.createUser({ username: form.username.trim(), password: form.password, role: form.role, locale: form.locale });
      notify.success(t('users.created', { name: form.username.trim() }));
    }
    open.value = false;
    emit('saved');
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
    :title="user ? t('users.editTitle', { name: user.username }) : t('users.createTitle')"
    :description="user ? undefined : t('users.createDescription')"
    :dirty="dirty"
    :busy="busy"
    :error="server.general()"
    :submit-label="user ? t('common.save') : t('common.create')"
    @submit="submit"
  >
    <template v-if="!user">
      <UiField :label="t('users.username')" :error="usernameError" required>
        <UiInput v-model="form.username" maxlength="100" autocomplete="off" autocapitalize="none" data-autofocus />
      </UiField>
      <UiField :label="t('users.password')" :hint="passwordHint" :error="passwordError" required>
        <UiInput v-model="form.password" type="password" maxlength="500" autocomplete="new-password" />
      </UiField>
    </template>
    <UiField :label="t('users.role')" :hint="t(`users.roleHint.${form.role}`)" :error="server.field('role')">
      <UiSelect v-model="form.role" :options="roleOptions" />
    </UiField>
    <UiField :label="t('users.locale')">
      <UiSelect v-model="form.locale" :options="localeOptions" />
    </UiField>
  </UiFormDialog>
</template>
