<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAsync } from '../../composables/useAsync.js';
import { useFormat } from '../../composables/useFormat.js';
import { events as eventsApi, type EventHistoryView } from '../../lib/api/index.js';
import EditionStatusBadge from '../ui/EditionStatusBadge.vue';
import UiBadge from '../ui/UiBadge.vue';
import UiLoadState from '../ui/UiLoadState.vue';
import UiSection from '../ui/UiSection.vue';

/**
 * Ordered vs. consumed per variety for the editions of this edition's event, newest first. Scrolls sideways on a phone
 * with the row labels staying in view. `refreshKey` reloads it when the edition changed (e.g. got settled).
 */
const props = defineProps<{ editionId: string; eventId: string; refreshKey?: number | string }>();
const { t } = useI18n();
const format = useFormat();

const unit = ref<'units' | 'litres'>('units');

const history = useAsync<EventHistoryView>(() => eventsApi.getEventHistory(props.eventId, 6));
watch(() => props.refreshKey, () => void history.run());

const data = computed(() => history.data.value ?? null);
type Cell = EventHistoryView['categories'][number]['varieties'][number]['cells'][number];
const cellAt = (cells: readonly Cell[], index: number, year: number) => cells[index]?.year === year ? cells[index] : cells.find((c) => c.year === year);

const amount = (cell: Cell | undefined) => {
  if (!cell) return '–';
  if (unit.value === 'units') return `${format.integer(cell.orderedUnits)} / ${cell.consumedUnits === null ? '–' : format.integer(cell.consumedUnits)}`;
  return `${format.litresValue(cell.orderedLiters)} / ${cell.consumedLiters === null ? '–' : format.litresValue(cell.consumedLiters)}`;
};
const totalOf = (totals: EventHistoryView['categories'][number]['totals'], year: number) => {
  const total = totals.find((x) => x.year === year);
  return total ? `${format.litresValue(total.orderedLiters)} / ${total.consumedLiters === null ? '–' : format.litresValue(total.consumedLiters)}` : '–';
};
</script>

<template>
  <UiSection :title="t('history.title')" :description="t('history.description')">
    <template #actions>
      <div class="segmented" role="group" :aria-label="t('history.unit')">
        <button type="button" :aria-pressed="unit === 'units'" @click="unit = 'units'">{{ t('history.units') }}</button>
        <button type="button" :aria-pressed="unit === 'litres'" @click="unit = 'litres'">{{ t('history.litres') }}</button>
      </div>
    </template>

    <UiLoadState :loading="history.loading.value" :error="history.error.value" :ready="history.loaded.value" @retry="history.retry">
      <p v-if="!data || data.editions.length === 0" class="muted">{{ t('history.empty') }}</p>
      <div v-else class="scroll" tabindex="0" role="region" :aria-label="t('history.title')">
        <table>
          <caption class="visually-hidden">{{ t('history.caption', { event: data.event.name }) }}</caption>
          <thead>
            <tr>
              <th scope="col" class="label">{{ t('history.variety') }}</th>
              <th v-for="edition in data.editions" :key="edition.editionId" scope="col" :class="{ current: edition.editionId === editionId }">
                <span class="year">{{ edition.year }}</span>
                <EditionStatusBadge :status="edition.status" />
                <UiBadge v-if="edition.orderAssumed" tone="warning" :title="t('history.assumedHint')">{{ t('history.assumed') }}</UiBadge>
                <span v-if="edition.headcount" class="small muted">{{ t('units.people', { count: format.integer(edition.headcount) }, edition.headcount) }}</span>
              </th>
            </tr>
            <tr class="legend">
              <td :colspan="data.editions.length + 1" class="small muted">{{ t('history.legend') }}</td>
            </tr>
          </thead>
          <tbody v-for="category in data.categories" :key="category.categoryId">
            <tr class="category">
              <th scope="row" class="label">{{ category.category }}</th>
              <td v-for="edition in data.editions" :key="edition.editionId" :class="{ current: edition.editionId === editionId }">{{ totalOf(category.totals, edition.year) }}</td>
            </tr>
            <tr v-for="variety in category.varieties" :key="variety.varietyId">
              <th scope="row" class="label variety">{{ variety.variety }}</th>
              <td v-for="(edition, index) in data.editions" :key="edition.editionId" :class="{ current: edition.editionId === editionId }">
                {{ amount(cellAt(variety.cells, index, edition.year)) }}
                <UiBadge v-if="cellAt(variety.cells, index, edition.year)?.soldOut" tone="warning">{{ t('history.soldOut') }}</UiBadge>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </UiLoadState>
  </UiSection>
</template>

<style scoped>
.scroll {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

th,
td {
  padding: 0.4rem 0.75rem;
  border-bottom: 1px solid var(--border);
  text-align: end;
  white-space: nowrap;
  vertical-align: top;
}

thead th {
  background: var(--surface);
}

thead th:not(.label) {
  display: table-cell;
}

.label {
  position: sticky;
  inset-inline-start: 0;
  z-index: 1;
  min-width: 9rem;
  text-align: start;
  background: var(--surface);
  border-inline-end: 1px solid var(--border);
}

.variety {
  padding-inline-start: 1.5rem;
  font-weight: 400;
}

.category th,
.category td {
  font-weight: 700;
  background: var(--buffer);
}

.category .label {
  background: color-mix(in srgb, var(--surface) 90%, var(--fg));
}

.year {
  display: block;
  font-size: 1.05rem;
}

.current {
  background: var(--selected);
}

.legend td {
  text-align: start;
  white-space: normal;
}
</style>
