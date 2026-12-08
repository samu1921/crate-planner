<script setup lang="ts">
/** A button with only an icon (the default slot). `label` is required: it is the accessible name and the tooltip. */
withDefaults(defineProps<{ label: string; variant?: 'secondary' | 'danger' | 'ghost'; type?: 'button' | 'submit'; disabled?: boolean; pressed?: boolean }>(), {
  variant: 'ghost',
  type: 'button',
});
</script>

<template>
  <button class="ui-icon-button" :class="`v-${variant}`" :type="type" :disabled="disabled" :title="label" :aria-label="label" :aria-pressed="pressed">
    <slot />
  </button>
</template>

<style scoped>
.ui-icon-button {
  display: inline-grid;
  place-items: center;
  /* 2.25rem is the minimum comfortable touch size next to other controls */
  width: var(--control-height);
  height: var(--control-height);
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius);
  font: inherit;
  color: var(--fg-secondary);
  background: transparent;
  cursor: pointer;
}

.v-secondary {
  border-color: var(--border-strong);
  background: var(--surface-raised);
}

.v-danger {
  color: var(--danger);
}

.ui-icon-button:hover:not(:disabled) {
  color: var(--fg);
  background: var(--buffer);
}

.v-danger:hover:not(:disabled) {
  color: var(--danger);
  background: var(--danger-bg);
}

.ui-icon-button[aria-pressed='true'] {
  color: var(--accent);
  background: var(--selected);
}

.ui-icon-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
