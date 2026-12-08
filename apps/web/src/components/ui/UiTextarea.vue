<script setup lang="ts">
import { computed } from 'vue';
import { useField } from './fieldContext.js';

/** Multi-line text control (notes, addresses). `rows` sets the initial height. */
defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ rows?: number }>(), { rows: 3 });
const model = defineModel<string | null>({ default: '' });
const field = useField();
const context = computed(() => field?.());
</script>

<template>
  <textarea
    v-bind="$attrs"
    :id="context?.id ?? ($attrs.id as string | undefined)"
    :value="model ?? ''"
    class="ui-control"
    :rows="rows"
    :required="context?.required || undefined"
    :aria-invalid="context?.invalid || undefined"
    :aria-describedby="context?.describedBy"
    @input="model = ($event.target as HTMLTextAreaElement).value"
  />
</template>
