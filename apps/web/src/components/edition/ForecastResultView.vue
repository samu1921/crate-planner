<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import type { Forecast, ForecastLineView } from '../../lib/api/index.js';
import UiAlert from '../ui/UiAlert.vue';
import UiButton from '../ui/UiButton.vue';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiTable, { type TableColumn } from '../ui/UiTable.vue';

/** A forecast next to the current order: suggested vs. current quantity with the explanation, and open questions. */
export interface ForecastAnswer {
  category: string | null;
  variety: string;
  mode: 'share' | 'packages';
  value: number;
}

const props = defineProps<{ forecast: Forecast; canAnswer: boolean; busy?: boolean }>();
const emit = defineEmits<{ answer: [answers: ForecastAnswer[]] }>();
const { t } = useI18n();
const format = useFormat();

interface Slot {
  key: string;
  category: string | null;
  variety: string;
  /** Categories without any history can only be answered with a fixed quantity */
  fixedOnly: boolean;
  mode: 'share' | 'packages';
  value: number | null;
}
const slots = reactive<Slot[]>([]);

// One slot per variety that needs a number; rebuilt when a new result arrives
watch(
  () => props.forecast.forecastId,
  () => {
    slots.splice(
      0,
      slots.length,
      ...props.forecast.missing.flatMap((m, index) =>
        m.kind === 'noHistory'
          ? []
          : m.varieties.map((variety) => ({ key: `${index}:${variety}`, category: m.category, variety, fixedOnly: m.kind === 'categoryDemandUnknown', mode: (m.kind === 'categoryDemandUnknown' ? 'packages' : 'share') as 'share' | 'packages', value: null })),
      ),
    );
  },
  { immediate: true },
);

const slotsOf = (index: number) => slots.filter((s) => s.key.startsWith(`${index}:`));
const complete = computed(() => slots.length > 0 && slots.every((s) => s.value !== null));
const modeOptions = computed(() => [
  { value: 'share', label: t('forecast.options.addMode.share') },
  { value: 'packages', label: t('forecast.options.addMode.packages') },
]);
const submit = () => emit('answer', slots.map((s) => ({ category: s.category, variety: s.variety, mode: s.mode, value: s.value! })));

const groups = computed(() => {
  const byCategory = new Map<string, ForecastLineView[]>();
  for (const line of props.forecast.lines) byCategory.set(line.category, [...(byCategory.get(line.category) ?? []), line]);
  return [...byCategory.entries()].map(([category, lines]) => ({ category, lines, trace: props.forecast.categories.find((c) => c.category === category) }));
});

const columns = computed<TableColumn[]>(() => [
  { key: 'article', label: t('orderLines.columns.article'), rowHeader: true },
  { key: 'suggested', label: t('orderLines.columns.suggested'), align: 'end' },
  { key: 'current', label: t('forecast.result.current'), align: 'end' },
  { key: 'explanation', label: t('forecast.result.explanation') },
]);
const differs = (line: ForecastLineView) => line.currentPackages !== line.suggestedPackages;
</script>

<template>
  <div class="result stack">
    <p class="basis muted small">
      {{ t('forecast.result.basis', { event: forecast.basis.event, years: forecast.basis.years.join(', '), source: t(`enums.forecastBasis.${forecast.basis.source}`) }) }}
    </p>

    <UiAlert v-if="forecast.status === 'needsInput'" variant="warning" :title="t('forecast.result.needsInput')">
      <p class="small">{{ t('forecast.result.needsInputHint') }}</p>
      <form class="questions" @submit.prevent="submit">
        <fieldset v-for="(missing, index) in forecast.missing" :key="index" class="question">
          <legend>{{ missing.question }}</legend>
          <div v-for="slot in slotsOf(index)" :key="slot.key" class="slot">
            <span class="variety">{{ slot.variety }}</span>
            <template v-if="canAnswer">
              <UiField v-if="!slot.fixedOnly" :label="t('forecast.result.answerKind')"><UiSelect v-model="slot.mode" :options="modeOptions" /></UiField>
              <UiField :label="slot.mode === 'share' ? t('forecast.options.share') : t('forecast.options.packages')">
                <UiInput v-model="slot.value" type="number" min="0" :max="slot.mode === 'share' ? 100 : undefined" :inputmode="slot.mode === 'share' ? 'decimal' : 'numeric'" />
              </UiField>
            </template>
          </div>
        </fieldset>
        <div v-if="canAnswer && slots.length > 0"><UiButton type="submit" :disabled="!complete" :loading="busy">{{ t('forecast.result.answer') }}</UiButton></div>
      </form>
    </UiAlert>

    <div v-for="group in groups" :key="group.category" class="group">
      <h4>{{ group.category }}</h4>
      <p v-if="group.trace" class="muted small trace">{{ group.trace.explanation }}</p>
      <UiTable :columns="columns" :rows="group.lines" :row-key="(row: ForecastLineView) => row.article.id" :caption="group.category">
        <template #cell-article="{ row }">
          <span class="name">{{ row.article.name }}</span>
          <span class="meta">{{ row.packageLabel }} · {{ row.variety }}</span>
        </template>
        <template #cell-suggested="{ row }"><strong class="num">{{ format.packages(row.suggestedPackages, row.unitsPerPackage) }}</strong></template>
        <template #cell-current="{ row }">
          <span v-if="row.currentPackages === null" class="muted">{{ t('forecast.result.notInOrder') }}</span>
          <span v-else class="num" :class="{ different: differs(row) }">{{ format.packages(row.currentPackages, row.unitsPerPackage) }}</span>
        </template>
        <template #cell-explanation="{ row }"><span class="small">{{ row.explanation }}</span></template>
      </UiTable>
    </div>

    <div v-if="forecast.removed.length > 0" class="removed">
      <h4>{{ t('forecast.result.removed') }}</h4>
      <ul>
        <li v-for="removed in forecast.removed" :key="removed.variety">
          {{ removed.movedTo.length > 0
            ? t('forecast.result.removedMoved', { variety: removed.variety, percent: format.percent(removed.sharePercent), to: removed.movedTo.join(', ') })
            : t('forecast.result.removedDropped', { variety: removed.variety, percent: format.percent(removed.sharePercent) }) }}
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
h4 {
  margin: 0;
  font-size: 1rem;
}

.group {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.trace {
  margin: 0;
}

.name {
  display: block;
  font-weight: 600;
}

.meta {
  display: block;
  font-size: var(--text-sm);
  color: var(--muted);
  font-weight: 400;
}

.different {
  color: var(--warning-text);
  font-weight: 700;
}

.questions {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-2);
}

.question {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-2) 0 0;
  border: 0;
  min-width: 0;
}

.question legend {
  padding: 0;
  font-weight: 600;
}

.slot {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
  gap: var(--space-2) var(--space-3);
  align-items: end;
}

.variety {
  align-self: center;
  font-weight: 600;
}

.removed ul {
  margin: var(--space-1) 0 0;
  padding-inline-start: 1.2rem;
}

/* Every category table lines up with the others: same column widths */
:deep(.ui-table) {
  table-layout: fixed;
}

:deep(.ui-table thead th:first-child) {
  width: 38%;
}
</style>
