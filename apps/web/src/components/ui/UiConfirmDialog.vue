<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { answerConfirm, pendingConfirm } from '../../composables/useConfirm.js';
import UiButton from './UiButton.vue';
import UiDialog from './UiDialog.vue';

/** Renders the question asked through `useConfirm().confirm(...)`. Mounted once, by the app shell. */
const { t } = useI18n();
const open = computed({
  get: () => pendingConfirm.value !== null,
  // Closing by Escape, backdrop or the close button means "no"
  set: (value) => {
    if (!value) answerConfirm(false);
  },
});
</script>

<template>
  <UiDialog v-model:open="open" :title="pendingConfirm?.title ?? ''" :description="pendingConfirm?.message" size="sm">
    <template #footer>
      <UiButton variant="secondary" @click="answerConfirm(false)">{{ pendingConfirm?.cancelLabel ?? t('common.cancel') }}</UiButton>
      <UiButton :variant="pendingConfirm?.danger ? 'danger' : 'primary'" data-autofocus @click="answerConfirm(true)">
        {{ pendingConfirm?.confirmLabel ?? t('common.confirm') }}
      </UiButton>
    </template>
  </UiDialog>
</template>
