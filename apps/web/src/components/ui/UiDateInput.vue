<script setup lang="ts">
import { computed } from 'vue';
import { useField } from './fieldContext.js';

/** Calendar day: value is `YYYY-MM-DD` or null when empty (the format the API uses). The browser shows its own picker. */
defineOptions({ inheritAttrs: false });
const model = defineModel<string | null>({ default: null });
const field = useField();
const context = computed(() => field?.());
</script>

<template>
  <input
    v-bind="$attrs"
    :id="context?.id ?? ($attrs.id as string | undefined)"
    class="ui-control"
    type="date"
    :value="model ?? ''"
    :required="context?.required || undefined"
    :aria-invalid="context?.invalid || undefined"
    :aria-describedby="context?.describedBy"
    @input="model = ($event.target as HTMLInputElement).value || null"
  />
</template>
