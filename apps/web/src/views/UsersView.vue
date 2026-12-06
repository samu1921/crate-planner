<script setup lang="ts">
import { LOCALES, ROLES, type Locale, type Role } from '@crate-planner/domain';
import { UserPlus } from '@lucide/vue';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { api, errorText } from '../lib/api.js';
import { useAuthStore } from '../stores/auth.js';

interface Account {
  id: string;
  username: string;
  role: Role;
  locale: Locale;
}

const { t, te } = useI18n();
const auth = useAuthStore();
const accounts = ref<Account[]>([]);
const form = ref({ username: '', password: '', role: 'viewer' as Role, locale: 'de' as Locale });
const error = ref('');
const message = ref('');

async function load() {
  accounts.value = (await api<{ users: Account[] }>('GET', '/api/users')).users;
}
onMounted(() => void load().catch((e) => (error.value = errorText(t, te, e))));

async function run(action: () => Promise<unknown>, success: string) {
  error.value = '';
  message.value = '';
  try {
    await action();
    message.value = success;
    await load();
  } catch (e) {
    error.value = errorText(t, te, e);
    // The list may be stale after a conflict (e.g. the user was removed meanwhile)
    await load().catch(() => null);
  }
}

const create = () =>
  run(async () => {
    await api('POST', '/api/users', form.value);
    form.value = { username: '', password: '', role: 'viewer', locale: form.value.locale };
  }, t('users.created'));
const setRole = (a: Account, role: Role) => run(() => api('PATCH', `/api/users/${a.id}`, { role }), t('users.saved'));
function resetPassword(a: Account) {
  const password = prompt(t('users.resetPrompt', { name: a.username }));
  if (password) void run(() => api('PATCH', `/api/users/${a.id}`, { password }), t('users.passwordReset', { name: a.username }));
}
function remove(a: Account) {
  if (confirm(t('users.deleteConfirm', { name: a.username }))) void run(() => api('DELETE', `/api/users/${a.id}`), t('users.deleted'));
}
</script>

<template>
  <div class="page stack">
    <h1>{{ t('users.title') }}</h1>
    <section class="card">
      <p class="muted small">{{ t('users.rolesHint') }}</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">{{ t('users.username') }}</th>
              <th scope="col">{{ t('users.role') }}</th>
              <th scope="col">{{ t('users.locale') }}</th>
              <th scope="col"><span class="visually-hidden">{{ t('common.actions') }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in accounts" :key="a.id">
              <th scope="row">
                {{ a.username }}
                <span v-if="a.id === auth.user?.id" class="badge">{{ t('common.you') }}</span>
              </th>
              <td>
                <select :value="a.role" :aria-label="`${t('users.role')}: ${a.username}`" @change="setRole(a, ($event.target as HTMLSelectElement).value as Role)">
                  <option v-for="r in ROLES" :key="r" :value="r">{{ t(`enums.role.${r}`) }}</option>
                </select>
              </td>
              <td>{{ t(`enums.locale.${a.locale}`) }}</td>
              <td class="button-row">
                <button type="button" class="button secondary small" @click="resetPassword(a)">{{ t('users.resetPassword') }}</button>
                <button v-if="a.id !== auth.user?.id" type="button" class="button secondary small" @click="remove(a)">{{ t('common.delete') }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="card" aria-labelledby="create-user">
      <h2 id="create-user"><UserPlus aria-hidden="true" />{{ t('users.create') }}</h2>
      <form class="fields" @submit.prevent="create">
        <label class="field">
          <span>{{ t('users.username') }}</span>
          <input v-model.trim="form.username" type="text" required minlength="2" maxlength="100" autocomplete="off" />
        </label>
        <label class="field">
          <span>{{ t('users.password') }}</span>
          <input v-model="form.password" type="password" required minlength="12" maxlength="500" autocomplete="new-password" />
        </label>
        <label class="field">
          <span>{{ t('users.role') }}</span>
          <select v-model="form.role">
            <option v-for="r in ROLES" :key="r" :value="r">{{ t(`enums.role.${r}`) }}</option>
          </select>
        </label>
        <label class="field">
          <span>{{ t('users.locale') }}</span>
          <select v-model="form.locale">
            <option v-for="code in LOCALES" :key="code" :value="code">{{ t(`enums.locale.${code}`) }}</option>
          </select>
        </label>
        <div class="field form-actions">
          <button type="submit" class="button">{{ t('users.create') }}</button>
        </div>
      </form>
    </section>

    <p v-if="message" class="muted" role="status">{{ message }}</p>
    <p v-if="error" class="warning-text" role="alert">{{ error }}</p>
  </div>
</template>
