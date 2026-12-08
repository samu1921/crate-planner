<script setup lang="ts">
import { computed } from 'vue';
import { useField } from './fieldContext.js';

/**
 * Single-line text control. `type="number"` gives a number (or null when empty) instead of a string.
 * Other attributes (placeholder, autocomplete, maxlength, min, max, inputmode …) go to the `<input>` and win over the defaults.
 */
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ type?: 'text' | 'email' | 'tel' | 'url' | 'password' | 'search' | 'number' }>(), { type: 'text' });
const model = defineModel<string | number | null>({ default: '' });
const field = useField();
const context = computed(() => field?.());

function onInput(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  model.value = props.type === 'number' ? (value === '' ? null : Number(value)) : value;
}
</script>

<template>
  <input
    :inputmode="type === 'number' ? 'decimal' : undefined"
    v-bind="$attrs"
    :id="context?.id ?? ($attrs.id as string | undefined)"
    class="ui-control"
    :type="type"
    :value="model ?? ''"
    :required="context?.required || undefined"
    :aria-invalid="context?.invalid || undefined"
    :aria-describedby="context?.describedBy"
    @input="onInput"
  />
</template>
