<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import AppLogo from '../components/AppLogo.vue';
import { errorText } from '../lib/api.js';
import { useAuthStore } from '../stores/auth.js';

const { t, te } = useI18n();
const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const username = ref('');
const password = ref('');
const error = ref('');
const busy = ref(false);

/** Only paths inside the app: "//host" or "https://…" in the query must not become an open redirect */
function redirectTarget(): string {
  const wanted = route.query.redirect;
  return typeof wanted === 'string' && wanted.startsWith('/') && !wanted.startsWith('//') ? wanted : '/';
}

async function submit() {
  busy.value = true;
  error.value = '';
  try {
    await auth.login(username.value, password.value);
    await router.replace(redirectTarget());
  } catch (e) {
    error.value = errorText(t, te, e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="card narrow login-card">
    <div class="login-brand">
      <AppLogo :size="48" />
      <div>
        <p class="login-app">{{ t('common.appName') }}</p>
        <p class="muted small">{{ t('common.tagline') }}</p>
      </div>
    </div>
    <h1>{{ t('auth.title') }}</h1>
    <form class="stack" @submit.prevent="submit">
      <label class="field">
        <span>{{ t('auth.username') }}</span>
        <input v-model="username" type="text" autocomplete="username" required />
      </label>
      <label class="field">
        <span>{{ t('auth.password') }}</span>
        <input v-model="password" type="password" autocomplete="current-password" required />
      </label>
      <p v-if="error" class="warning-text" role="alert">{{ error }}</p>
      <button type="submit" class="button" :disabled="busy">{{ t('auth.submit') }}</button>
    </form>
  </section>
</template>
