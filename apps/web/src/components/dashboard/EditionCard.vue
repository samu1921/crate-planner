<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import type { EditionListItem } from '../../lib/api/types.js';
import EditionStatusBadge from '../ui/EditionStatusBadge.vue';
import UiBadge from '../ui/UiBadge.vue';

/**
 * One edition as a card: event, year, status and the facts that matter at a glance. The whole title is the link.
 */
const props = defineProps<{ edition: EditionListItem; today: string }>();
const { t } = useI18n();
const format = useFormat();

// A past event whose invoice has not been applied yet needs somebody's attention
const needsInvoice = computed(() => props.edition.status !== 'settled' && props.edition.eventDate !== null && props.edition.eventDate < props.today);
</script>

<template>
  <article class="edition-card" :class="{ settled: edition.status === 'settled' }">
    <header>
      <h3 class="title">
        <RouterLink :to="{ name: 'edition', params: { id: edition.editionId } }" class="stretched">{{ edition.event }} {{ edition.year }}</RouterLink>
      </h3>
      <EditionStatusBadge :status="edition.status" />
    </header>
    <dl>
      <div>
        <dt>{{ t('dashboard.card.eventDate') }}</dt>
        <dd>{{ edition.eventDate ? format.date(edition.eventDate) : t('dashboard.card.noDate') }}</dd>
      </div>
      <div v-if="edition.handoverAt">
        <dt>{{ t(`dashboard.card.handover.${edition.handover}`) }}</dt>
        <dd>{{ format.localDateTime(edition.handoverAt) }}</dd>
      </div>
      <div>
        <dt>{{ t('dashboard.card.lines') }}</dt>
        <dd>{{ t('dashboard.card.lineCount', { count: format.integer(edition.lineCount) }, edition.lineCount) }}</dd>
      </div>
      <div v-if="edition.orderNumber">
        <dt>{{ t('dashboard.card.orderNumber') }}</dt>
        <dd class="nowrap">{{ edition.orderNumber }}</dd>
      </div>
    </dl>
    <footer v-if="edition.invoiceStatus || needsInvoice">
      <UiBadge v-if="edition.invoiceStatus" :tone="edition.invoiceStatus === 'applied' ? 'success' : 'warning'">
        {{ t('dashboard.card.invoice', { status: t(`enums.invoiceStatus.${edition.invoiceStatus}`) }) }}
      </UiBadge>
      <UiBadge v-else-if="needsInvoice" tone="warning">{{ t('dashboard.card.invoiceOutstanding') }}</UiBadge>
    </footer>
  </article>
</template>

<style scoped>
.edition-card {
  position: relative;
  display: grid;
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.edition-card:hover {
  border-color: var(--border-strong);
}

.edition-card:focus-within {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
}

.title {
  display: block;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* The link covers the whole card, so a tap anywhere opens the edition */
.stretched {
  font-weight: 600;
  color: var(--fg);
  text-decoration: none;
}

.stretched::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
}

.stretched:focus-visible {
  outline: none;
}

dl {
  display: grid;
  gap: 0.2rem;
  margin: 0;
  font-size: var(--text-sm);
}

dl > div {
  display: flex;
  gap: var(--space-2);
  justify-content: space-between;
}

dt {
  color: var(--muted);
}

dd {
  margin: 0;
  text-align: end;
  font-variant-numeric: tabular-nums;
}

.settled .title .stretched {
  color: var(--fg-secondary);
}
</style>
