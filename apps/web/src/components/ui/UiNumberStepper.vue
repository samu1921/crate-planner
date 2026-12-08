<script setup lang="ts">
import { Minus, Plus } from '@lucide/vue';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useField } from './fieldContext.js';

/**
 * Whole-number input with − and + buttons, for package counts. Keyboard: ArrowUp/ArrowDown step, typing works too;
 * the value is clamped to `min`/`max` when the field is left. An empty field counts as `min`.
 */
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ min?: number; max?: number; step?: number; disabled?: boolean }>(), { min: 0, step: 1 });
const model = defineModel<number>({ default: 0 });
const { t } = useI18n();
const field = useField();
const context = computed(() => field?.());

const clamp = (value: number) => Math.min(props.max ?? Infinity, Math.max(props.min, value));
const atMin = computed(() => model.value <= props.min);
const atMax = computed(() => props.max !== undefined && model.value >= props.max);

function change(direction: 1 | -1) {
  model.value = clamp(model.value + direction * props.step);
}

function onInput(event: Event) {
  const digits = (event.target as HTMLInputElement).value.replace(/[^\d-]/g, '');
  const value = Number.parseInt(digits, 10);
  if (!Number.isNaN(value)) model.value = value;
}

function onBlur(event: Event) {
  model.value = clamp(Number.isFinite(model.value) ? model.value : props.min);
  (event.target as HTMLInputElement).value = String(model.value);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  change(event.key === 'ArrowUp' ? 1 : -1);
}
</script>

<template>
  <div class="ui-stepper" :class="{ disabled }">
    <button type="button" class="step" :disabled="disabled || atMin" :aria-label="t('common.stepper.decrease')" :title="t('common.stepper.decrease')" @click="change(-1)">
      <Minus aria-hidden="true" />
    </button>
    <input
      v-bind="$attrs"
      :id="context?.id ?? ($attrs.id as string | undefined)"
      class="value"
      type="text"
      inputmode="numeric"
      :value="model"
      :disabled="disabled"
      :aria-invalid="context?.invalid || undefined"
      :aria-describedby="context?.describedBy"
      @input="onInput"
      @blur="onBlur"
      @keydown="onKeydown"
    />
    <button type="button" class="step" :disabled="disabled || atMax" :aria-label="t('common.stepper.increase')" :title="t('common.stepper.increase')" @click="change(1)">
      <Plus aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.ui-stepper {
  display: inline-flex;
  align-items: stretch;
  width: max-content;
  max-width: 100%;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface-raised);
  overflow: hidden;
}

.ui-stepper:focus-within {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.step {
  display: grid;
  place-items: center;
  width: var(--control-height);
  min-height: var(--control-height);
  padding: 0;
  border: 0;
  color: var(--fg-secondary);
  background: transparent;
  cursor: pointer;
}

.step:hover:not(:disabled) {
  color: var(--fg);
  background: var(--buffer);
}

.step:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.value {
  width: 3.5rem;
  min-width: 0;
  padding: 0 0.25rem;
  border: 0;
  border-inline: 1px solid var(--border);
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--fg);
  background: transparent;
}

.value:focus-visible {
  outline: none;
}
</style>
