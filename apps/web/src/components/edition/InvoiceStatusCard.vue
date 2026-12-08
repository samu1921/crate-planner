<script setup lang="ts">
import { Receipt } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import type { EditionDetail } from '../../lib/api/index.js';
import UiBadge from '../ui/UiBadge.vue';
import UiButton from '../ui/UiButton.vue';
import UiSection from '../ui/UiSection.vue';

/** Where the invoice stands, and the way to the review page. */
defineProps<{ edition: EditionDetail; canEdit: boolean }>();
const { t } = useI18n();
</script>

<template>
  <UiSection :title="t('edition.invoice.title')">
    <div class="line">
      <template v-if="edition.invoice">
        <UiBadge :tone="edition.invoice.status === 'applied' ? 'success' : 'warning'">{{ t(`enums.invoiceStatus.${edition.invoice.status}`) }}</UiBadge>
        <span>{{ edition.invoice.status === 'applied' ? t('edition.invoice.applied') : edition.invoice.canApply ? t('edition.invoice.ready') : t('edition.invoice.needsReview') }}</span>
      </template>
      <span v-else class="muted">{{ edition.status === 'draft' ? t('edition.invoice.noneDraft') : t('edition.invoice.none') }}</span>
    </div>
    <div v-if="edition.invoice || canEdit">
      <UiButton variant="secondary" :to="{ name: 'invoice', params: { id: edition.editionId } }">
        <template #icon><Receipt aria-hidden="true" /></template>{{ edition.invoice ? t('edition.invoice.open') : t('edition.invoice.enter') }}
      </UiButton>
    </div>
  </UiSection>
</template>

<style scoped>
.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
</style>
