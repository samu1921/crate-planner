<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useConfirm } from '../../composables/useConfirm.js';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import { invoices, type EditionDetail, type Invoice, type InvoiceApplied, type InvoiceMappingInput } from '../../lib/api/index.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import EditionStatusBadge from '../ui/EditionStatusBadge.vue';
import UiAlert from '../ui/UiAlert.vue';
import UiBadge from '../ui/UiBadge.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiSection from '../ui/UiSection.vue';
import UiTable, { type TableColumn } from '../ui/UiTable.vue';
import LineMapping, { type MappingDraft } from './LineMapping.vue';

/**
 * A recorded invoice: what was read, how each line was matched, what is wrong with it, what it would write into
 * the edition, and the steps to get there (map open lines, apply). Mapping and applying go through the server, which
 * decides what is allowed; this screen only makes the state and the consequences visible.
 */
const props = defineProps<{ invoice: Invoice; edition: EditionDetail; canEdit: boolean }>();
const emit = defineEmits<{ 'update:invoice': [invoice: Invoice]; applied: [result: InvoiceApplied]; rerecord: []; refresh: []; dirty: [dirty: boolean] }>();
const { t } = useI18n();
const format = useFormat();
const notify = useNotify();
const { confirm } = useConfirm();
const assortment = useAssortmentStore();

const drafts = ref<Record<number, MappingDraft | null>>({});
const editing = ref<number[]>([]);
const remember = ref(true);
const force = ref(false);
const savingMapping = ref(false);
const applying = ref(false);
const mappingError = ref<string | null>(null);
const applyError = ref<string | null>(null);

const applied = computed(() => props.invoice.status === 'applied');
const pending = computed(() => Object.entries(drafts.value).filter((entry): entry is [string, MappingDraft] => entry[1] !== null));
watch(() => pending.value.length > 0, (value) => emit('dirty', value), { immediate: true });
// A different invoice (re-recorded, reloaded) starts without half-made decisions
watch(() => props.invoice.invoiceId + props.invoice.lines.length, () => {
  drafts.value = {};
  editing.value = [];
});

const supplierArticles = computed(() => assortment.activeArticles.filter((a) => a.supplierId === props.edition.supplier.id));
const discrepantLines = computed(() => new Set(props.invoice.validation.discrepancies.flatMap((d) => (d.lineIndex === null ? [] : [d.lineIndex]))));
const canMap = computed(() => props.canEdit && !applied.value);
const isOpen = (line: Invoice['lines'][number]) => line.status === 'unmatched' || editing.value.includes(line.lineIndex);

function toggleEdit(index: number) {
  if (editing.value.includes(index)) {
    editing.value = editing.value.filter((i) => i !== index);
    delete drafts.value[index];
  } else editing.value = [...editing.value, index];
}

const lineTone = (status: Invoice['lines'][number]['status']) => ({ matched: 'success', unmatched: 'warning', deposit: 'neutral' }) as const satisfies Record<string, string>;

async function saveMappings() {
  savingMapping.value = true;
  mappingError.value = null;
  const mappings: InvoiceMappingInput['mappings'] = pending.value.map(([index, d]) =>
    d.kind === 'article'
      ? { lineIndex: Number(index), articleId: d.articleId }
      : {
          lineIndex: Number(index),
          newArticle: { variety: d.varietyId, name: d.name, volumeMl: d.volumeMl, unitsPerPackage: d.unitsPerPackage, ...(d.articleNo && { supplierArticleNo: d.articleNo }) },
        },
  );
  try {
    const result = await invoices.confirmMapping(props.invoice.invoiceId, { mappings, rememberAlias: remember.value });
    drafts.value = {};
    editing.value = [];
    force.value = false;
    notify.success(t('invoice.mapping.saved'));
    emit('update:invoice', result);
    // New articles belong to the assortment now
    void assortment.refresh().catch(() => undefined);
  } catch (e) {
    mappingError.value = notify.message(e);
  } finally {
    savingMapping.value = false;
  }
}

const ready = computed(() => props.invoice.unmatchedCount === 0 && (props.invoice.validation.ok || force.value) && pending.value.length === 0);
const editionName = computed(() => `${props.edition.event} ${props.edition.year}`);

async function apply() {
  const confirmed = await confirm({
    title: t('invoice.apply.confirmTitle'),
    message: t(force.value ? 'invoice.apply.confirmForced' : 'invoice.apply.confirmMessage', { edition: editionName.value }),
    confirmLabel: t('invoice.apply.button'),
    danger: force.value,
  });
  if (!confirmed) return;
  applying.value = true;
  applyError.value = null;
  try {
    const result = await invoices.applyInvoice(props.invoice.invoiceId, force.value);
    notify.success(t('invoice.apply.done'));
    emit('applied', result);
  } catch (e) {
    applyError.value = notify.message(e);
    // The server judged on its current state: show that state
    emit('refresh');
  } finally {
    applying.value = false;
  }
}

const previewColumns = computed<TableColumn[]>(() => [
  { key: 'article', label: t('invoice.preview.article'), rowHeader: true },
  { key: 'units', label: t('invoice.preview.invoiced'), align: 'end' },
  { key: 'orderedUnits', label: t('invoice.preview.ordered'), align: 'end' },
  { key: 'soldOut', label: t('invoice.preview.soldOut') },
]);
</script>

<template>
  <div class="stack-lg">
    <UiSection :title="t('invoice.summary.title')">
      <template v-if="canEdit" #actions><UiButton variant="secondary" @click="emit('rerecord')">{{ t('invoice.summary.rerecord') }}</UiButton></template>
      <dl class="summary">
        <div><dt>{{ t('invoice.summary.status') }}</dt><dd><UiBadge :tone="applied ? 'success' : 'warning'">{{ t(`enums.invoiceStatus.${invoice.status}`) }}</UiBadge> <UiBadge v-if="invoice.forced" tone="danger">{{ t('invoice.summary.forced') }}</UiBadge></dd></div>
        <div v-if="invoice.invoiceNo"><dt>{{ t('invoice.entry.invoiceNo') }}</dt><dd>{{ invoice.invoiceNo }}</dd></div>
        <div v-if="invoice.invoiceDate"><dt>{{ t('invoice.entry.invoiceDate') }}</dt><dd>{{ format.date(invoice.invoiceDate) }}</dd></div>
        <div><dt>{{ t('invoice.summary.linesTotal') }}</dt><dd class="num">{{ format.euros(invoice.validation.linesTotal) }}</dd></div>
        <div><dt>{{ t('invoice.entry.total') }}</dt><dd class="num">{{ format.euros(invoice.validation.invoiceTotal) }}</dd></div>
        <div v-if="invoice.appliedAt"><dt>{{ t('invoice.summary.appliedAt') }}</dt><dd>{{ format.dateTime(invoice.appliedAt) }}</dd></div>
      </dl>

      <UiAlert v-if="invoice.validation.ok" variant="success">{{ t('invoice.validation.ok') }}</UiAlert>
      <UiAlert v-else variant="warning" :title="t('invoice.validation.title', { count: invoice.validation.discrepancies.length }, invoice.validation.discrepancies.length)">
        <ul class="discrepancies">
          <li v-for="(d, index) in invoice.validation.discrepancies" :key="index">{{ d.message }}</li>
        </ul>
      </UiAlert>
    </UiSection>

    <UiSection :title="t('invoice.lines.title')" :description="invoice.unmatchedCount > 0 ? t('invoice.lines.unmatched', { count: invoice.unmatchedCount }, invoice.unmatchedCount) : t('invoice.lines.allMatched')">
      <ol class="lines">
        <li v-for="line in invoice.lines" :key="line.lineIndex" class="line" :class="{ discrepant: discrepantLines.has(line.lineIndex), open: line.status === 'unmatched' }">
          <div class="head">
            <span class="index">{{ line.lineIndex + 1 }}</span>
            <span class="description">{{ line.description }}</span>
            <UiBadge :tone="lineTone(line.status)[line.status]">{{ t(`enums.invoiceLineStatus.${line.status}`) }}</UiBadge>
          </div>
          <p v-if="line.status === 'matched' && line.article" class="match">
            <span>{{ line.article.name }}</span>
            <UiBadge v-if="line.via" tone="neutral">{{ t(`enums.invoiceMatchVia.${line.via}`) }}</UiBadge>
            <span v-if="line.units !== null" class="muted num">{{ t('units.bottles', { count: format.integer(line.units) }, line.units) }}</span>
            <UiButton v-if="canMap" size="sm" variant="ghost" :aria-expanded="editing.includes(line.lineIndex)" @click="toggleEdit(line.lineIndex)">{{ editing.includes(line.lineIndex) ? t('common.cancel') : t('invoice.mapping.change') }}</UiButton>
          </p>
          <p v-else-if="line.status === 'deposit'" class="muted small">{{ t('invoice.lines.deposit') }}</p>
          <p v-else-if="!canEdit" class="muted small">{{ t('invoice.lines.openReadonly') }}</p>
          <LineMapping v-if="canMap && isOpen(line)" v-model="drafts[line.lineIndex]" :line="line" :articles="supplierArticles" :varieties="assortment.activeVarieties" />
        </li>
      </ol>

      <div v-if="canMap && (pending.length > 0 || mappingError)" class="stack-sm savemapping">
        <UiCheckbox v-model="remember" :label="t('invoice.mapping.remember')" :hint="t('invoice.mapping.rememberHint')" />
        <UiAlert v-if="mappingError" variant="error">{{ mappingError }}</UiAlert>
        <div><UiButton :loading="savingMapping" :disabled="pending.length === 0" @click="saveMappings">{{ t('invoice.mapping.save', { count: pending.length }, pending.length) }}</UiButton></div>
      </div>
      <p v-if="applied && canEdit" class="muted small">{{ t('invoice.lines.appliedHint') }}</p>
    </UiSection>

    <UiSection :title="t('invoice.preview.title')" :description="t('invoice.preview.description')">
      <p v-if="invoice.unmatchedCount > 0" class="muted">{{ t('invoice.preview.waiting') }}</p>
      <UiTable v-else :columns="previewColumns" :rows="invoice.consumptionPreview" :row-key="(row) => row.article" :caption="t('invoice.preview.title')">
        <template #cell-units="{ row }"><span class="num">{{ format.integer(row.units) }}</span></template>
        <template #cell-orderedUnits="{ row }"><span class="num">{{ format.integer(row.orderedUnits) }}</span></template>
        <template #cell-soldOut="{ row }"><UiBadge v-if="row.soldOut" tone="warning">{{ t('orderLines.soldOut') }}</UiBadge><span v-else class="muted">–</span></template>
        <template #empty>{{ t('invoice.preview.empty') }}</template>
      </UiTable>
    </UiSection>

    <UiSection :title="t('invoice.apply.title')">
      <template v-if="applied">
        <UiAlert variant="success">
          {{ t('invoice.apply.appliedInfo', { edition: editionName }) }}
          <template #actions><UiButton size="sm" variant="secondary" :to="{ name: 'edition', params: { id: edition.editionId } }">{{ t('invoice.apply.toEdition') }}</UiButton></template>
        </UiAlert>
        <p v-if="edition.status !== 'settled'" class="muted small">{{ t('invoice.apply.notSettled') }}</p>
      </template>
      <template v-else-if="canEdit">
        <p class="muted">{{ t('invoice.apply.explain', { edition: editionName }) }}</p>
        <UiAlert v-if="invoice.unmatchedCount > 0" variant="info">{{ t('invoice.apply.blockedUnmatched', { count: invoice.unmatchedCount }, invoice.unmatchedCount) }}</UiAlert>
        <UiAlert v-else-if="pending.length > 0" variant="info">{{ t('invoice.apply.blockedPending') }}</UiAlert>
        <div v-if="!invoice.validation.ok && invoice.unmatchedCount === 0" class="force">
          <UiCheckbox v-model="force" :label="t('invoice.apply.force')" :hint="t('invoice.apply.forceHint')" />
        </div>
        <UiAlert v-if="applyError" variant="error">{{ applyError }}</UiAlert>
        <div><UiButton :loading="applying" :disabled="!ready" :variant="force ? 'danger' : 'primary'" @click="apply">{{ force ? t('invoice.apply.buttonForce') : t('invoice.apply.button') }}</UiButton></div>
      </template>
      <p v-else class="muted">{{ t('invoice.apply.readonly') }}</p>
    </UiSection>
  </div>
</template>

<style scoped>
.summary {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr));
  gap: var(--space-3) var(--space-4);
  margin: 0;
}

dt {
  font-size: var(--text-sm);
  color: var(--muted);
}

dd {
  margin: 0;
}

.discrepancies {
  margin: 0;
  padding-inline-start: 1.1rem;
}

.lines {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.line {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.line.open {
  border-color: var(--warning-border);
  background: var(--warning-bg);
}

.line.discrepant {
  border-inline-start: 4px solid var(--danger);
}

.head {
  display: flex;
  align-items: baseline;
  gap: var(--space-2) var(--space-3);
  flex-wrap: wrap;
}

.index {
  min-width: 1.5rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.description {
  flex: 1 1 12rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.match {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  margin: 0;
}

.line p {
  margin: 0;
}

.savemapping {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}

.force {
  padding: var(--space-3);
  border: 1px solid var(--warning-border);
  border-radius: var(--radius);
  background: var(--warning-bg);
}
</style>
