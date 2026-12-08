<script setup lang="ts">
import { useI18n } from 'vue-i18n';

/** A small rotating ring. Announces "Loading" to screen readers unless `decorative` (e.g. inside a busy button). */
defineProps<{ size?: number; decorative?: boolean }>();
const { t } = useI18n();
</script>

<template>
  <span class="ui-spinner" :style="{ '--size': `${size ?? 18}px` }" :role="decorative ? undefined : 'status'" :aria-hidden="decorative ? 'true' : undefined">
    <span v-if="!decorative" class="visually-hidden">{{ t('common.loading') }}</span>
  </span>
</template>

<style scoped>
.ui-spinner {
  display: inline-block;
  width: var(--size);
  height: var(--size);
  border: 2px solid var(--border-strong);
  border-top-color: var(--accent);
  border-radius: 50%;
  vertical-align: middle;
  animation: ui-spin 0.8s linear infinite;
}

@keyframes ui-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
