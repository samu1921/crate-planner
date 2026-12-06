<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../stores/auth.js';

const { t } = useI18n();
const auth = useAuthStore();
</script>

<template>
  <div class="page stack">
    <h1>{{ t('dashboard.title') }}</h1>
    <section class="card">
      <p>{{ t('dashboard.welcome', { username: auth.user?.username ?? '' }) }}</p>
      <p class="muted">{{ t('dashboard.placeholder') }}</p>
    </section>
  </div>
</template>
