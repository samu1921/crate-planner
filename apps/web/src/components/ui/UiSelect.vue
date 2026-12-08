<script setup lang="ts">
import { computed } from 'vue';
import { useField } from './fieldContext.js';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/**
 * Native select (best on phones). Values are strings; `''` means "nothing chosen". Give `options`, or put your own
 * `<option>`s in the default slot. `placeholder` adds a first empty option.
 */
defineOptions({ inheritAttrs: false });
defineProps<{ options?: readonly SelectOption[]; placeholder?: string }>();
const model = defineModel<string>({ default: '' });
const field = useField();
const context = computed(() => field?.());
</script>

<template>
  <select
    v-bind="$attrs"
    :id="context?.id ?? ($attrs.id as string | undefined)"
    v-model="model"
    class="ui-control"
    :required="context?.required || undefined"
    :aria-invalid="context?.invalid || undefined"
    :aria-describedby="context?.describedBy"
  >
    <option v-if="placeholder !== undefined" value="">{{ placeholder }}</option>
    <slot>
      <option v-for="option in options" :key="option.value" :value="option.value" :disabled="option.disabled">{{ option.label }}</option>
    </slot>
  </select>
</template>
