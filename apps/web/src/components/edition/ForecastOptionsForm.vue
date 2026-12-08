<script setup lang="ts">
import { Plus, X } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import type { EditionDetail, EventWithEditions } from '../../lib/api/index.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiButton from '../ui/UiButton.vue';
import UiField from '../ui/UiField.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import type { AddMode, ForecastOptions } from './forecastOptions.js';

/** The knobs of a suggestion: headcount and demand, history, buffers, and changes to the assortment. */
const props = defineProps<{ edition: EditionDetail; events: readonly EventWithEditions[] }>();
const options = defineModel<ForecastOptions>({ required: true });
const { t } = useI18n();
const format = useFormat();
const assortment = useAssortmentStore();

const varietyLabel = (id: string) => {
  const variety = assortment.varietyById.get(id);
  return variety ? `${variety.name} (${variety.category})` : id;
};
const varietyOptions = computed(() =>
  assortment.activeVarieties
    .filter((v) => assortment.articlesOf(v.id).some((a) => a.active && a.supplierId === props.edition.supplier.id))
    .map((v) => ({ value: v.id, label: varietyLabel(v.id) })),
);
const articleOptions = (varietyId: string) =>
  assortment
    .articlesOf(varietyId)
    .filter((a) => a.active && a.supplierId === props.edition.supplier.id)
    .map((a) => ({ value: a.id, label: `${a.name} · ${format.packageLabel(a)}` }));

const removable = computed(() => varietyOptions.value.filter((v) => !options.value.remove.includes(v.value)));
const modes = computed<{ value: AddMode; label: string }[]>(() => (['history', 'share', 'packages'] as const).map((value) => ({ value, label: t(`forecast.options.addMode.${value}`) })));
const eventOptions = computed(() => props.events.filter((e) => e.active).map((e) => ({ value: e.id, label: e.name })));

// The select only collects a choice: it moves into the list of removed varieties and the select is empty again
const removePick = ref('');
watch(removePick, (id) => {
  if (!id) return;
  options.value.remove.push(id);
  removePick.value = '';
});
const removeRemoved = (id: string) => (options.value.remove = options.value.remove.filter((v) => v !== id));
const addVariety = () => options.value.add.push({ varietyId: '', articleId: '', mode: 'history', share: null, packages: null });
const addSwap = () => options.value.swap.push({ varietyId: '', articleId: '' });
const setBuffer = (categoryId: string, value: string | number | null) => (options.value.buffers[categoryId] = value === null || value === '' ? null : Number(value));
</script>

<template>
  <div class="options stack">
    <div class="grid-3">
      <UiField :label="t('forecast.options.headcount')" :hint="t('forecast.options.headcountHint')">
        <UiInput v-model="options.headcount" type="number" min="1" inputmode="numeric" :placeholder="edition.headcount ? format.integer(edition.headcount) : ''" />
      </UiField>
      <UiField :label="t('forecast.options.demand')" :hint="t('forecast.options.demandHint')">
        <div class="demand">
          <input v-model.number="options.demandPercent" type="range" min="-50" max="100" step="5" :aria-label="t('forecast.options.demand')" />
          <UiInput v-model="options.demandPercent" type="number" min="-90" max="400" step="1" inputmode="numeric" class="demand-number" />
          <span aria-hidden="true">%</span>
        </div>
      </UiField>
      <UiField :label="t('forecast.options.historyCount')" :hint="t('forecast.options.historyCountHint')">
        <UiInput v-model="options.historyCount" type="number" min="1" max="10" inputmode="numeric" :placeholder="t('forecast.options.historyCountDefault')" />
      </UiField>
    </div>

    <fieldset class="group">
      <legend>{{ t('forecast.options.removeTitle') }}</legend>
      <div class="chips">
        <span v-for="id in options.remove" :key="id" class="chip">
          {{ varietyLabel(id) }}
          <UiIconButton :label="t('forecast.options.removeUndo', { variety: varietyLabel(id) })" @click="removeRemoved(id)"><X aria-hidden="true" /></UiIconButton>
        </span>
      </div>
      <UiField :label="t('forecast.options.removePick')">
        <UiSelect v-model="removePick" :options="removable" :placeholder="t('forecast.options.removePlaceholder')" />
      </UiField>
    </fieldset>

    <fieldset class="group">
      <legend>{{ t('forecast.options.addTitle') }}</legend>
      <p class="muted small">{{ t('forecast.options.addHint') }}</p>
      <div v-for="(row, index) in options.add" :key="index" class="row">
        <UiField :label="t('forecast.options.addVariety')">
          <UiSelect v-model="row.varietyId" :options="varietyOptions" :placeholder="t('forecast.options.choose')" @update:model-value="row.articleId = ''" />
        </UiField>
        <UiField :label="t('forecast.options.addArticle')">
          <UiSelect v-model="row.articleId" :options="articleOptions(row.varietyId)" :placeholder="t('forecast.options.automatic')" :disabled="!row.varietyId" />
        </UiField>
        <UiField :label="t('forecast.options.addBasis')">
          <UiSelect v-model="row.mode" :options="modes" />
        </UiField>
        <UiField v-if="row.mode === 'share'" :label="t('forecast.options.share')">
          <UiInput v-model="row.share" type="number" min="0" max="100" inputmode="decimal" />
        </UiField>
        <UiField v-else-if="row.mode === 'packages'" :label="t('forecast.options.packages')">
          <UiInput v-model="row.packages" type="number" min="0" inputmode="numeric" />
        </UiField>
        <div class="row-remove">
          <UiIconButton :label="t('forecast.options.removeRow')" variant="danger" @click="options.add.splice(index, 1)"><X aria-hidden="true" /></UiIconButton>
        </div>
      </div>
      <div><UiButton size="sm" variant="secondary" @click="addVariety"><template #icon><Plus aria-hidden="true" /></template>{{ t('forecast.options.addRow') }}</UiButton></div>
    </fieldset>

    <fieldset class="group">
      <legend>{{ t('forecast.options.swapTitle') }}</legend>
      <p class="muted small">{{ t('forecast.options.swapHint') }}</p>
      <div v-for="(row, index) in options.swap" :key="index" class="row two">
        <UiField :label="t('forecast.options.addVariety')">
          <UiSelect v-model="row.varietyId" :options="varietyOptions" :placeholder="t('forecast.options.choose')" @update:model-value="row.articleId = ''" />
        </UiField>
        <UiField :label="t('forecast.options.swapArticle')">
          <UiSelect v-model="row.articleId" :options="articleOptions(row.varietyId)" :placeholder="t('forecast.options.choose')" :disabled="!row.varietyId" />
        </UiField>
        <div class="row-remove">
          <UiIconButton :label="t('forecast.options.removeRow')" variant="danger" @click="options.swap.splice(index, 1)"><X aria-hidden="true" /></UiIconButton>
        </div>
      </div>
      <div><UiButton size="sm" variant="secondary" @click="addSwap"><template #icon><Plus aria-hidden="true" /></template>{{ t('forecast.options.swapRow') }}</UiButton></div>
    </fieldset>

    <details class="advanced">
      <summary>{{ t('forecast.options.advanced') }}</summary>
      <div class="stack">
        <p class="muted small">{{ t('forecast.options.bufferHint') }}</p>
        <div class="grid-3">
          <UiField v-for="category in assortment.categories" :key="category.id" :label="t('forecast.options.buffer', { category: category.name })">
            <UiInput :model-value="options.buffers[category.id] ?? null" type="number" min="0" max="500" inputmode="decimal" :placeholder="format.integer(category.bufferPercent)" @update:model-value="setBuffer(category.id, $event)" />
          </UiField>
        </div>
        <UiField :label="t('forecast.options.basedOn')" :hint="t('forecast.options.basedOnHint')">
          <UiSelect v-model="options.basedOnEvent" :options="eventOptions" :placeholder="t('forecast.options.basedOnDefault')" />
        </UiField>
      </div>
    </details>
  </div>
</template>

<style scoped>
.group {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

legend {
  padding-inline: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--fg-secondary);
}

.group p {
  margin: 0;
}

.demand {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.demand input[type='range'] {
  flex: 1;
  min-width: 0;
  accent-color: var(--accent);
}

.demand-number {
  width: 5rem;
  flex: none;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
  padding: 0.1rem 0.25rem 0.1rem 0.7rem;
  border-radius: 999px;
  background: var(--buffer);
}

.row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)) auto;
  gap: var(--space-2) var(--space-3);
  align-items: end;
}

.row-remove {
  display: flex;
  align-items: end;
}

summary {
  cursor: pointer;
  font-weight: 600;
  margin-bottom: var(--space-2);
}
</style>
