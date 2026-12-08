<script setup lang="ts">
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useConfirm } from '../../composables/useConfirm.js';
import UiAlert from '../ui/UiAlert.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * A dialog around one form: fields in the default slot, Cancel and a submit button in the footer, an inline alert for
 * errors the fields do not show themselves. With `dirty`, every way of closing (button, Escape, backdrop) first asks
 * whether the changes may be discarded.
 */
const props = defineProps<{
  title: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
  /** The form differs from what was loaded */
  dirty: boolean;
  busy?: boolean;
  /** Already translated message for errors that belong to no field */
  error?: string;
  submitLabel?: string;
  submitVariant?: 'primary' | 'danger';
}>();
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ submit: [] }>();
const { t } = useI18n();
const { confirm } = useConfirm();
const formId = useId();

async function requestOpen(value: boolean) {
  if (value || !props.dirty) {
    open.value = value;
    return;
  }
  const discard = await confirm({
    title: t('common.unsaved.title'),
    message: t('common.unsaved.message'),
    confirmLabel: t('common.unsaved.leave'),
    cancelLabel: t('common.unsaved.stay'),
    danger: true,
  });
  if (discard) open.value = false;
}
</script>

<template>
  <UiDialog :open="open" :title="title" :description="description" :size="size ?? 'md'" @update:open="requestOpen">
    <form :id="formId" class="stack" novalidate @submit.prevent="emit('submit')">
      <UiAlert v-if="error" variant="error">{{ error }}</UiAlert>
      <slot />
    </form>
    <template #footer>
      <UiButton variant="secondary" @click="requestOpen(false)">{{ t('common.cancel') }}</UiButton>
      <UiButton type="submit" :form="formId" :variant="submitVariant ?? 'primary'" :loading="busy">{{ submitLabel ?? t('common.save') }}</UiButton>
    </template>
  </UiDialog>
</template>
