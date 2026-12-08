<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import { RouterLink } from 'vue-router';
import UiSpinner from './UiSpinner.vue';

/**
 * Button or, with `to`, a router link that looks like one. `loading` disables it and shows a spinner in place of
 * the icon (the width does not jump). Put an icon in the `icon` slot, the label in the default slot.
 */
const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
    size?: 'md' | 'sm';
    type?: 'button' | 'submit' | 'reset';
    loading?: boolean;
    disabled?: boolean;
    to?: RouteLocationRaw;
  }>(),
  { variant: 'primary', size: 'md', type: 'button' },
);
</script>

<template>
  <RouterLink v-if="to && !disabled" :to="to" class="ui-button" :class="[`v-${variant}`, `s-${size}`]">
    <slot name="icon" />
    <slot />
  </RouterLink>
  <button v-else class="ui-button" :class="[`v-${variant}`, `s-${size}`]" :type="props.type" :disabled="disabled || loading" :aria-busy="loading || undefined">
    <UiSpinner v-if="loading" :size="16" decorative />
    <slot v-else name="icon" />
    <slot />
  </button>
</template>

<style scoped>
.ui-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-height: var(--control-height);
  padding: 0.35rem 0.9rem;
  border: 1px solid transparent;
  border-radius: var(--radius);
  font: inherit;
  font-weight: 500;
  line-height: 1.2;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s, border-color 0.12s;
}

.s-sm {
  min-height: 1.85rem;
  padding: 0.2rem 0.6rem;
  font-size: var(--text-sm);
}

.v-primary {
  color: var(--accent-contrast);
  background: var(--accent);
}

.v-primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.v-secondary {
  color: var(--fg);
  border-color: var(--border-strong);
  background: var(--surface-raised);
}

.v-secondary:hover:not(:disabled) {
  background: var(--buffer);
}

.v-danger {
  color: var(--danger-contrast);
  background: var(--danger);
}

.v-danger:hover:not(:disabled) {
  filter: brightness(0.92);
}

.v-ghost {
  color: var(--fg-secondary);
  background: transparent;
}

.v-ghost:hover:not(:disabled) {
  color: var(--fg);
  background: var(--buffer);
}

.ui-button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

/* Busy is not "unavailable": keep full colour, show the wait cursor */
.ui-button[aria-busy='true']:disabled {
  opacity: 1;
  cursor: progress;
}
</style>
