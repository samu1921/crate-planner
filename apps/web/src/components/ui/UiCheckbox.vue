<script setup lang="ts">
import { useId } from 'vue';

/** Checkbox with its own label (and optional hint). */
defineProps<{ label: string; hint?: string; disabled?: boolean }>();
const model = defineModel<boolean>({ default: false });
const id = useId();
</script>

<template>
  <div class="ui-checkbox">
    <input :id="id" v-model="model" type="checkbox" :disabled="disabled" :aria-describedby="hint ? `${id}-hint` : undefined" />
    <label :for="id">{{ label }}</label>
    <p v-if="hint" :id="`${id}-hint`" class="hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.ui-checkbox {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  column-gap: 0.6rem;
}

input {
  width: 1.15rem;
  height: 1.15rem;
  margin: 0;
  accent-color: var(--accent);
}

label {
  cursor: pointer;
}

input:disabled,
input:disabled + label {
  opacity: 0.6;
  cursor: not-allowed;
}

.hint {
  grid-column: 2;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--muted);
}
</style>
