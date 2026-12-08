<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, TriangleAlert } from '@lucide/vue';
import { computed } from 'vue';

/**
 * Inline message. Errors and warnings are announced at once (`role="alert"`), the others politely. Optional bold
 * `title`; buttons for a way out (retry, reload) go in the `actions` slot.
 */
const props = withDefaults(defineProps<{ variant?: 'info' | 'success' | 'warning' | 'error'; title?: string }>(), { variant: 'info' });
const icon = computed(() => ({ info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert })[props.variant]);
</script>

<template>
  <div class="ui-alert" :class="`v-${variant}`" :role="variant === 'error' || variant === 'warning' ? 'alert' : 'status'">
    <component :is="icon" class="lucide icon" aria-hidden="true" />
    <div class="content">
      <p v-if="title" class="title">{{ title }}</p>
      <div class="text"><slot /></div>
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </div>
  </div>
</template>

<style scoped>
.ui-alert {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--tone-border);
  border-radius: var(--radius-lg);
  color: var(--tone-fg);
  background: var(--tone-bg);
}

.v-info {
  --tone-fg: var(--info-fg);
  --tone-bg: var(--info-bg);
  --tone-border: var(--info-border);
}

.v-success {
  --tone-fg: var(--success-fg);
  --tone-bg: var(--success-bg);
  --tone-border: var(--success-border);
}

.v-warning {
  --tone-fg: var(--warning-fg);
  --tone-bg: var(--warning-bg);
  --tone-border: var(--warning-border);
}

.v-error {
  --tone-fg: var(--danger-fg);
  --tone-bg: var(--danger-bg);
  --tone-border: var(--danger-border);
}

.icon {
  margin-top: 0.15rem;
}

.content {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.title {
  margin: 0;
  font-weight: 700;
}

.text {
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
</style>
