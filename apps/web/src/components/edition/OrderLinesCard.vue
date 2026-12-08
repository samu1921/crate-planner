<script setup lang="ts">
import { Pin, Trash2, Undo2 } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import { editions, type EditionDetail, type OrderLine, type OrderLineOrigin } from '../../lib/api/index.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiAlert from '../ui/UiAlert.vue';
import UiBadge from '../ui/UiBadge.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiField from '../ui/UiField.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNumberStepper from '../ui/UiNumberStepper.vue';
import UiSection from '../ui/UiSection.vue';
import UiTable, { type TableColumn } from '../ui/UiTable.vue';
import UiPicker, { type PickerOption } from '../ui/UiPicker.vue';

/**
 * The order lines grouped by category. Editors change quantities, add and remove articles in a draft that is saved
 * in one step (one version bump, merge mode, so lines nobody touched stay as they are). After settlement the same
 * lines show what was consumed against what was ordered.
 */
const props = defineProps<{ edition: EditionDetail; canEdit: boolean }>();
const emit = defineEmits<{ saved: []; dirty: [dirty: boolean] }>();
const { t } = useI18n();
const format = useFormat();
const notify = useNotify();
const assortment = useAssortmentStore();

interface Row {
  articleId: string;
  lineId: string | null;
  name: string;
  packageLabel: string;
  unitsPerPackage: number;
  volumeMl: number;
  categoryId: string;
  categoryName: string;
  varietyName: string;
  suggested: number | null;
  /** What the server has (0 for a line that is not saved yet) */
  original: number;
  ordered: number;
  origin: OrderLineOrigin;
  manualOverride: boolean;
  /** Free remark; '' = none. `originalNote` is what the server has */
  note: string;
  originalNote: string;
  explanation: string | null;
  consumedUnits: number | null;
  soldOut: boolean;
  removed: boolean;
  isNew: boolean;
}

const fromLine = (line: OrderLine): Row => ({
  articleId: line.article.id,
  lineId: line.orderLineId,
  name: line.article.name,
  packageLabel: line.packageLabel,
  unitsPerPackage: line.unitsPerPackage,
  volumeMl: line.volumeMl,
  categoryId: line.category.id,
  categoryName: line.category.name,
  varietyName: line.variety.name,
  suggested: line.suggestedPackages,
  original: line.orderedPackages,
  ordered: line.orderedPackages,
  origin: line.origin,
  manualOverride: line.manualOverride,
  note: line.note ?? '',
  originalNote: line.note ?? '',
  explanation: line.explanation,
  consumedUnits: line.consumedUnits,
  soldOut: line.soldOut,
  removed: false,
  isNew: false,
});

const rows = ref<Row[]>(props.edition.lines.map(fromLine));
const saving = ref(false);
const busyLine = ref<string | null>(null);
const picked = ref('');

const settled = computed(() => props.edition.status === 'settled');
const editable = computed(() => props.canEdit && !settled.value);
const changed = (row: Row) => row.isNew || row.removed || row.ordered !== row.original || row.note.trim() !== row.originalNote;
const changedRows = computed(() => rows.value.filter(changed));
const dirty = computed(() => changedRows.value.length > 0);
watch(dirty, (value) => emit('dirty', value), { immediate: true });

function reset(lines: OrderLine[] = props.edition.lines) {
  rows.value = lines.map(fromLine);
}
// Follow the server while nothing is edited; edits in progress stay (they are sent as a diff, merge mode)
watch(() => props.edition.lines, (lines) => {
  if (!dirty.value) reset(lines);
});
defineExpose({ reset: () => reset() });

// Sorted like the server does (category, variety, article) so a newly added article lands in its group
const sortKey = (row: Row): [number, string, number, string, string] => {
  const category = assortment.categoryById.get(row.categoryId);
  const variety = [...assortment.varietyById.values()].find((v) => v.name === row.varietyName && v.categoryId === row.categoryId);
  return [category?.sortOrder ?? 0, row.categoryName, variety?.sortOrder ?? 0, row.varietyName, row.name];
};
const compareRows = (a: Row, b: Row) => {
  const [x, y] = [sortKey(a), sortKey(b)];
  return x[0] - y[0] || x[1].localeCompare(y[1]) || x[2] - y[2] || x[3].localeCompare(y[3]) || x[4].localeCompare(y[4]);
};

const groups = computed(() => {
  const byCategory = new Map<string, { id: string; name: string; rows: Row[] }>();
  for (const row of [...rows.value].sort(compareRows)) {
    const group = byCategory.get(row.categoryId) ?? { id: row.categoryId, name: row.categoryName, rows: [] };
    group.rows.push(row);
    byCategory.set(row.categoryId, group);
  }
  return [...byCategory.values()];
});

const totals = computed(() => {
  const active = rows.value.filter((r) => !r.removed);
  return {
    crates: active.filter((r) => r.unitsPerPackage > 1).reduce((sum, r) => sum + r.ordered, 0),
    bottles: active.reduce((sum, r) => sum + r.ordered * r.unitsPerPackage, 0),
    ml: active.reduce((sum, r) => sum + r.ordered * r.unitsPerPackage * r.volumeMl, 0),
  };
});

const options = computed<PickerOption[]>(() => {
  const taken = new Set(rows.value.map((r) => r.articleId));
  return assortment.activeArticles
    .filter((a) => a.supplierId === props.edition.supplier.id && !taken.has(a.id))
    .map((a) => ({ id: a.id, label: a.name, hint: `${format.packageLabel(a)} · ${a.variety}` }));
});

function addArticle(articleId: string) {
  picked.value = '';
  const article = assortment.articleById.get(articleId);
  const variety = article && assortment.varietyById.get(article.varietyId);
  const category = variety && assortment.categoryById.get(variety.categoryId);
  if (!article || !variety || !category) return;
  rows.value.push({
    articleId,
    lineId: null,
    name: article.name,
    packageLabel: format.packageLabel(article),
    unitsPerPackage: article.unitsPerPackage,
    volumeMl: article.volumeMl,
    categoryId: category.id,
    categoryName: category.name,
    varietyName: variety.name,
    suggested: null,
    original: 0,
    ordered: 1,
    origin: 'manual',
    manualOverride: true,
    note: '',
    originalNote: '',
    explanation: null,
    consumedUnits: null,
    soldOut: false,
    removed: false,
    isNew: true,
  });
}

function remove(row: Row) {
  if (row.isNew) rows.value = rows.value.filter((r) => r !== row);
  else row.removed = true;
}

async function save() {
  if (!dirty.value || saving.value) return;
  saving.value = true;
  try {
    const updated = await editions.setOrderLines(props.edition.editionId, {
      mode: 'merge',
      lines: changedRows.value.map((r) => ({
        articleId: r.articleId,
        packages: r.removed ? 0 : r.ordered,
        // Only a changed note is sent, so a quantity edit never overwrites a note somebody else just wrote
        ...(!r.removed && r.note.trim() !== r.originalNote && { note: r.note.trim() || null }),
      })),
    });
    reset(updated.lines);
    notify.success(t('orderLines.saved'));
    emit('saved');
  } catch (e) {
    notify.error(e);
    // A conflict means the order moved on; the page reloads so the next edit starts from the truth
    emit('saved');
  } finally {
    saving.value = false;
  }
}

async function setSoldOut(row: Row, value: boolean) {
  if (!row.lineId) return;
  busyLine.value = row.lineId;
  try {
    await editions.updateOrderLine(props.edition.editionId, row.lineId, { soldOut: value });
    emit('saved');
  } catch (e) {
    notify.error(e);
    row.soldOut = !value;
  } finally {
    busyLine.value = null;
  }
}

const ORIGIN_TONE = { suggestion: 'accent', manual: 'neutral', invoice: 'info', assumed: 'warning' } as const satisfies Record<OrderLineOrigin, string>;

const columns = computed<TableColumn[]>(() =>
  settled.value
    ? [
        { key: 'article', label: t('orderLines.columns.article'), rowHeader: true },
        { key: 'ordered', label: t('orderLines.columns.ordered'), align: 'end' },
        { key: 'consumed', label: t('orderLines.columns.consumed'), align: 'end' },
        { key: 'soldOut', label: t('orderLines.columns.soldOut') },
      ]
    : [
        { key: 'article', label: t('orderLines.columns.article'), rowHeader: true },
        { key: 'suggested', label: t('orderLines.columns.suggested'), align: 'end' },
        { key: 'ordered', label: t('orderLines.columns.ordered'), align: 'end' },
        { key: 'origin', label: t('orderLines.columns.origin') },
        ...(editable.value ? [{ key: 'actions', label: t('common.actions'), labelHidden: true, align: 'end' as const }] : []),
      ],
);

const rowClass = (row: Row) => (row.removed ? 'row-removed' : changed(row) ? 'row-changed' : undefined);
</script>

<template>
  <UiSection :title="t('orderLines.title')" :description="settled ? t('orderLines.descriptionSettled') : t('orderLines.description')">
    <template v-if="editable" #actions>
      <div class="add">
        <UiField :label="t('orderLines.add')">
          <UiPicker v-model="picked" :options="options" :empty-text="t('edition.picker.none')" :placeholder="t('orderLines.addPlaceholder')" @pick="addArticle" />
        </UiField>
      </div>
    </template>

    <UiAlert v-if="edition.status === 'ordered' || edition.status === 'delivered'" variant="info">{{ t('orderLines.alreadyOrdered') }}</UiAlert>

    <p v-if="rows.length === 0" class="muted">{{ editable ? t('orderLines.empty') : t('orderLines.emptyReadonly') }}</p>

    <div v-for="group in groups" :key="group.id" class="group">
      <h3>{{ group.name }}</h3>
      <UiTable :columns="columns" :rows="group.rows" row-key="articleId" :caption="group.name" :row-class="rowClass">
        <template #cell-article="{ row }">
          <div class="article">
            <span class="name">{{ row.name }}</span>
            <span class="meta">{{ row.packageLabel }} · {{ row.varietyName }}</span>
            <span v-if="row.explanation" class="explanation">{{ row.explanation }}</span>
            <UiInput v-if="editable && !row.removed" v-model="row.note" class="note-input" maxlength="200" autocomplete="off" :aria-label="t('orderLines.noteFor', { article: row.name })" :placeholder="t('orderLines.notePlaceholder')" />
            <span v-else-if="row.note" class="note">{{ row.note }}</span>
          </div>
        </template>
        <template #cell-suggested="{ row }">
          <span v-if="row.suggested !== null" class="num">{{ format.packages(row.suggested, row.unitsPerPackage) }}</span>
          <span v-else class="muted" :title="t('orderLines.noSuggestion')">–</span>
        </template>
        <template #cell-ordered="{ row }">
          <template v-if="editable && !row.removed">
            <UiNumberStepper v-model="row.ordered" :min="1" :aria-label="t('orderLines.orderedFor', { article: row.name })" />
          </template>
          <span v-else-if="row.removed" class="muted">{{ t('orderLines.willRemove') }}</span>
          <span v-else class="num">{{ format.packages(row.ordered, row.unitsPerPackage) }}</span>
        </template>
        <template #cell-origin="{ row }">
          <span class="origin">
            <UiBadge :tone="ORIGIN_TONE[row.origin]">{{ t(`enums.orderLineOrigin.${row.origin}`) }}</UiBadge>
            <span v-if="row.manualOverride" class="pin" :title="t('orderLines.manualOverrideHint')">
              <Pin aria-hidden="true" /><span class="visually-hidden">{{ t('orderLines.manualOverride') }}</span>
            </span>
          </span>
        </template>
        <template #cell-actions="{ row }">
          <UiButton v-if="row.removed" size="sm" variant="ghost" @click="row.removed = false"><template #icon><Undo2 aria-hidden="true" /></template>{{ t('orderLines.undo') }}</UiButton>
          <UiIconButton v-else :label="t('orderLines.remove', { article: row.name })" variant="danger" @click="remove(row)"><Trash2 aria-hidden="true" /></UiIconButton>
        </template>
        <template #cell-consumed="{ row }">
          <span v-if="row.consumedUnits === null" class="muted">–</span>
          <span v-else-if="row.ordered === 0" class="num">
            {{ t('orderLines.consumedNotOrdered', { bottles: format.integer(row.consumedUnits), litres: format.litres(row.consumedUnits * row.volumeMl) }) }}
          </span>
          <span v-else class="num">
            {{ t('orderLines.consumedOf', { consumed: format.integer(row.consumedUnits), ordered: format.integer(row.ordered * row.unitsPerPackage), litres: format.litres(row.consumedUnits * row.volumeMl) }) }}
          </span>
        </template>
        <template #cell-soldOut="{ row }">
          <UiCheckbox v-if="canEdit" :model-value="row.soldOut" :label="t('orderLines.soldOut')" :disabled="busyLine === row.lineId" @update:model-value="setSoldOut(row, $event)" />
          <UiBadge v-else-if="row.soldOut" tone="warning">{{ t('orderLines.soldOut') }}</UiBadge>
          <span v-else class="muted">–</span>
        </template>
      </UiTable>
    </div>

    <p v-if="rows.length > 0" class="totals">
      <span class="muted">{{ t('orderLines.total') }}</span>
      <strong>{{ t('units.packages', { count: format.integer(totals.crates) }, totals.crates) }}</strong>
      <span aria-hidden="true">·</span>
      <strong>{{ t('units.bottles', { count: format.integer(totals.bottles) }, totals.bottles) }}</strong>
      <span aria-hidden="true">·</span>
      <span>{{ format.litres(totals.ml) }}</span>
    </p>
    <p v-if="settled && canEdit" class="muted small">{{ t('orderLines.soldOutHint') }}</p>

    <div v-if="dirty" class="savebar" role="region" :aria-label="t('orderLines.unsaved', { count: changedRows.length }, changedRows.length)">
      <span>{{ t('orderLines.unsaved', { count: changedRows.length }, changedRows.length) }}</span>
      <span class="cluster">
        <UiButton variant="ghost" :disabled="saving" @click="reset()">{{ t('orderLines.discard') }}</UiButton>
        <UiButton :loading="saving" @click="save">{{ t('orderLines.save') }}</UiButton>
      </span>
    </div>
  </UiSection>
</template>

<style scoped>
.add {
  width: min(100%, 22rem);
}

.group {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.article {
  display: grid;
  gap: 0.1rem;
  min-width: 0;
}

.name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.meta,
.explanation {
  font-size: var(--text-sm);
  color: var(--muted);
  font-weight: 400;
}

.explanation {
  max-width: 38rem;
}

.note {
  font-size: var(--text-sm);
  font-style: italic;
  overflow-wrap: anywhere;
}

.note-input {
  max-width: 24rem;
  margin-top: 0.2rem;
  font-size: var(--text-sm);
}

.origin {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.pin {
  display: inline-flex;
  color: var(--muted);
}

.totals {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
  margin: 0;
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}

.savebar {
  position: sticky;
  bottom: calc(var(--bottom-nav-height) + var(--space-2));
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  background: var(--surface-raised);
  box-shadow: var(--shadow);
}

:deep(.row-changed) {
  background: var(--selected);
}

:deep(.row-removed) {
  opacity: 0.65;
  text-decoration: line-through;
}

/* Every category table lines up with the others: same column widths */
:deep(.ui-table) {
  table-layout: fixed;
}

:deep(.ui-table thead th:first-child) {
  width: 38%;
}
</style>
