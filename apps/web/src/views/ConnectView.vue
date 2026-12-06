<script setup lang="ts">
import { useI18n } from 'vue-i18n';

const { t } = useI18n();
</script>

<template>
  <div class="page stack">
    <h1>{{ t('connect.title') }}</h1>
    <section class="card">
      <p class="muted">{{ t('connect.pending') }}</p>
    </section>
  </div>
</template>
