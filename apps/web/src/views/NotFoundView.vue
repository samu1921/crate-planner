<script setup lang="ts">
import { FileQuestion } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import PageHeader from '../components/ui/PageHeader.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';

const { t } = useI18n();
</script>

<template>
  <div class="page">
    <PageHeader :title="t('common.notFound.title')" />
    <UiEmptyState :title="t('common.notFound.message')">
      <template #icon><FileQuestion /></template>
      <template #actions><UiButton :to="{ name: 'dashboard' }">{{ t('common.notFound.home') }}</UiButton></template>
    </UiEmptyState>
  </div>
</template>
