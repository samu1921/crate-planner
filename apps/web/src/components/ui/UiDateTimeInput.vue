<script setup lang="ts">
import { computed } from 'vue';
import { useField } from './fieldContext.js';

/**
 * Local date and time without a time zone: value is `YYYY-MM-DDTHH:mm` (club time, exactly what the API sends and
 * expects) or null when empty. Seconds in an incoming value are dropped.
 */
defineOptions({ inheritAttrs: false });
const model = defineModel<string | null>({ default: null });
const field = useField();
const context = computed(() => field?.());
const shown = computed(() => model.value?.slice(0, 16) ?? '');
</script>

<template>
  <input
    v-bind="$attrs"
    :id="context?.id ?? ($attrs.id as string | undefined)"
    class="ui-control"
    type="datetime-local"
    :value="shown"
    :required="context?.required || undefined"
    :aria-invalid="context?.invalid || undefined"
    :aria-describedby="context?.describedBy"
    @input="model = ($event.target as HTMLInputElement).value || null"
  />
</template>
