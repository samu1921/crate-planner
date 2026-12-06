<script setup lang="ts">
import { LOCALES, type Locale } from '@crate-planner/domain';
import { KeyRound, Languages } from '@lucide/vue';
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import ConnectedApps from '../components/ConnectedApps.vue';
import { api, errorText } from '../lib/api.js';
import { useAuthStore } from '../stores/auth.js';

const { t, te, locale } = useI18n();
const auth = useAuthStore();
const form = ref({ current: '', next: '', repeat: '' });
const error = ref('');
const message = ref('');

async function changePassword() {
  error.value = '';
  message.value = '';
  if (form.value.next !== form.value.repeat) {
    error.value = t('account.mismatch');
    return;
  }
  try {
    await api('POST', '/api/auth/password', { current: form.value.current, next: form.value.next });
    form.value = { current: '', next: '', repeat: '' };
    message.value = t('account.changed');
  } catch (e) {
    error.value = errorText(t, te, e);
  }
}

async function changeLocale(event: Event) {
  error.value = '';
  message.value = '';
  try {
    await auth.changeLocale((event.target as HTMLSelectElement).value as Locale);
    message.value = t('account.languageSaved');
  } catch (e) {
    error.value = errorText(t, te, e);
  }
}
</script>

<template>
  <div class="page stack">
    <h1>{{ t('account.title') }}</h1>
    <section v-if="auth.user" class="card" aria-labelledby="account-language">
      <p>
        {{ t('account.signedInAs', { username: auth.user.username }) }} ·
        <span class="muted">{{ t(`enums.role.${auth.user.role}`) }} · {{ auth.user.club.shortName }}</span>
      </p>
      <h2 id="account-language"><Languages aria-hidden="true" />{{ t('account.language') }}</h2>
      <label class="field">
        <span class="visually-hidden">{{ t('account.language') }}</span>
        <select :value="locale" @change="changeLocale">
          <option v-for="code in LOCALES" :key="code" :value="code">{{ t(`enums.locale.${code}`) }}</option>
        </select>
      </label>
      <p class="muted small">{{ t('account.languageHint') }}</p>
    </section>

    <section class="card" aria-labelledby="account-password">
      <h2 id="account-password"><KeyRound aria-hidden="true" />{{ t('account.password') }}</h2>
      <form class="fields" @submit.prevent="changePassword">
        <label class="field">
          <span>{{ t('account.current') }}</span>
          <input v-model="form.current" type="password" required autocomplete="current-password" />
        </label>
        <label class="field">
          <span>{{ t('account.next') }}</span>
          <input v-model="form.next" type="password" required minlength="12" autocomplete="new-password" />
        </label>
        <label class="field">
          <span>{{ t('account.repeat') }}</span>
          <input v-model="form.repeat" type="password" required minlength="12" autocomplete="new-password" />
        </label>
        <div class="field form-actions">
          <button type="submit" class="button">{{ t('account.save') }}</button>
        </div>
      </form>
      <p class="muted small">{{ t('account.hint') }}</p>
    </section>

    <ConnectedApps />

    <p v-if="message" class="muted" role="status">{{ message }}</p>
    <p v-if="error" class="warning-text" role="alert">{{ error }}</p>
  </div>
</template>
