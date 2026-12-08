<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { errorMessage } from '../../lib/errors.js';
import UiAlert from './UiAlert.vue';
import UiButton from './UiButton.vue';
import UiSkeleton from './UiSkeleton.vue';

/**
 * The usual three states of a loaded screen part. Show the content (default slot) once `ready`; before that a
 * skeleton while `loading`, or, when loading failed, the translated error with a "try again" button (`retry` event).
 * Reloading with data on screen keeps showing the data.
 */
defineProps<{ loading: boolean; error: unknown; ready: boolean }>();
defineEmits<{ retry: [] }>();
const { t, te } = useI18n();
</script>

<template>
  <slot v-if="ready" />
  <UiAlert v-else-if="error" variant="error">
    {{ errorMessage(error, t, { has: te }) }}
    <template #actions><UiButton size="sm" variant="secondary" @click="$emit('retry')">{{ t('common.retry') }}</UiButton></template>
  </UiAlert>
  <slot v-else-if="loading" name="skeleton"><UiSkeleton :lines="4" /></slot>
</template>
