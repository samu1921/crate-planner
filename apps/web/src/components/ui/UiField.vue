<script setup lang="ts">
import { computed, useId } from 'vue';
import { provideField } from './fieldContext.js';

/**
 * Label, hint and error around one control. The control inside (UiInput, UiSelect, UiTextarea, UiDateInput,
 * UiDateTimeInput, UiNumberStepper) picks up id, `aria-describedby`, `aria-invalid` and `required` automatically.
 * `error` is the already translated message; setting it marks the control invalid.
 */
const props = defineProps<{ label: string; hint?: string; error?: string; required?: boolean }>();
const id = useId();
const hintId = `${id}-hint`;
const errorId = `${id}-error`;

provideField(() => ({
  id,
  describedBy: [props.hint ? hintId : '', props.error ? errorId : ''].filter(Boolean).join(' ') || undefined,
  invalid: Boolean(props.error),
  required: Boolean(props.required),
}));

const hasError = computed(() => Boolean(props.error));
</script>

<template>
  <div class="ui-field">
    <label :for="id" class="label">
      {{ label }}<span v-if="required" class="required" aria-hidden="true"> *</span>
    </label>
    <slot />
    <p v-if="hint" :id="hintId" class="hint">{{ hint }}</p>
    <p v-if="hasError" :id="errorId" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.ui-field {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
  align-content: start;
}

.label {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--fg-secondary);
}

.required {
  color: var(--danger);
}

.hint,
.error {
  margin: 0;
  font-size: var(--text-sm);
}

.hint {
  color: var(--muted);
}

.error {
  color: var(--danger-fg);
  font-weight: 500;
}
</style>
