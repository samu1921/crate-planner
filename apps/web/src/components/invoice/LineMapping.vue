<script setup lang="ts">
import { computed, reactive, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import type { Article, InvoiceLineMatch, Variety } from '../../lib/api/index.js';
import UiPicker, { type PickerOption } from '../ui/UiPicker.vue';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/** What the user decided for one invoice line; `null` while the choice is incomplete. */
export type MappingDraft =
  | { kind: 'article'; articleId: string }
  | { kind: 'new'; varietyId: string; name: string; articleNo: string; volumeMl: number; unitsPerPackage: number };

/**
 * The ways to resolve an invoice line: one of the suggested articles, any other article of the supplier, or a new
 * article (name, variety, volume, units per package). Reports the decision through `v-model`.
 */
const props = defineProps<{ line: InvoiceLineMatch; articles: readonly Article[]; varieties: readonly Variety[] }>();
const draft = defineModel<MappingDraft | null>({ default: null });
const { t } = useI18n();
const format = useFormat();
const name = `mapping-${useId()}`;

const choice = ref('');
const otherId = ref('');
const fresh = reactive({ varietyId: props.line.candidateVarieties[0]?.id ?? '', name: props.line.description, articleNo: '', litres: null as number | null, units: null as number | null });

const suggested = computed(() => new Set(props.line.candidateVarieties.map((v) => v.id)));
const varietyOptions = computed(() => [
  ...props.line.candidateVarieties.map((v) => ({ value: v.id, label: t('invoice.mapping.suggestedVariety', { variety: v.name }) })),
  ...props.varieties.filter((v) => !suggested.value.has(v.id)).map((v) => ({ value: v.id, label: `${v.name} (${v.category})` })),
]);
const articleOptions = computed<PickerOption[]>(() => props.articles.map((a) => ({ id: a.id, label: a.name, hint: `${format.packageLabel(a)} · ${a.variety}` })));

function decision(): MappingDraft | null {
  if (choice.value.startsWith('c:')) return { kind: 'article', articleId: choice.value.slice(2) };
  if (choice.value === 'other') return otherId.value ? { kind: 'article', articleId: otherId.value } : null;
  if (choice.value === 'new') {
    const ok = fresh.varietyId && fresh.name.trim() && fresh.litres && fresh.litres > 0 && fresh.units && fresh.units >= 1 && Number.isInteger(fresh.units);
    return ok ? { kind: 'new', varietyId: fresh.varietyId, name: fresh.name.trim(), articleNo: fresh.articleNo.trim(), volumeMl: Math.round(fresh.litres! * 1000), unitsPerPackage: fresh.units! } : null;
  }
  return null;
}
watch([choice, otherId, fresh], () => (draft.value = decision()), { deep: true });
</script>

<template>
  <fieldset class="mapping">
    <legend>{{ t('invoice.mapping.choose') }}</legend>

    <label v-for="candidate in line.candidates" :key="candidate.articleId" class="option">
      <input v-model="choice" type="radio" :name="name" :value="`c:${candidate.articleId}`" />
      <span>
        {{ candidate.name }}
        <span class="muted small">{{ candidate.packageLabel }} · {{ t('invoice.mapping.similarity', { percent: format.percent(candidate.score * 100) }) }}</span>
      </span>
    </label>

    <div class="option block">
      <label class="radio"><input v-model="choice" type="radio" :name="name" value="other" /><span>{{ t('invoice.mapping.other') }}</span></label>
      <UiField v-if="choice === 'other'" :label="t('invoice.mapping.otherArticle')"><UiPicker v-model="otherId" :options="articleOptions" :empty-text="t('edition.picker.none')" :placeholder="t('invoice.mapping.search')" /></UiField>
    </div>

    <div class="option block">
      <label class="radio"><input v-model="choice" type="radio" :name="name" value="new" /><span>{{ t('invoice.mapping.new') }}</span></label>
      <div v-if="choice === 'new'" class="grid-2 fresh">
        <UiField :label="t('invoice.mapping.newName')" required><UiInput v-model="fresh.name" maxlength="200" /></UiField>
        <UiField :label="t('invoice.mapping.newVariety')" required><UiSelect v-model="fresh.varietyId" :options="varietyOptions" :placeholder="t('invoice.mapping.chooseVariety')" /></UiField>
        <UiField :label="t('invoice.mapping.newVolume')" required><UiInput v-model="fresh.litres" type="number" min="0" step="0.01" inputmode="decimal" /></UiField>
        <UiField :label="t('invoice.mapping.newUnits')" :hint="t('invoice.mapping.newUnitsHint')" required><UiInput v-model="fresh.units" type="number" min="1" step="1" inputmode="numeric" /></UiField>
        <UiField :label="t('invoice.mapping.newArticleNo')" :hint="t('invoice.mapping.newArticleNoHint')"><UiInput v-model="fresh.articleNo" maxlength="50" /></UiField>
      </div>
    </div>
  </fieldset>
</template>

<style scoped>
.mapping {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: var(--space-3);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius);
}

legend {
  padding-inline: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--fg-secondary);
}

.option,
.radio {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  cursor: pointer;
}

.option.block {
  flex-direction: column;
  cursor: default;
}

.option input[type='radio'] {
  width: 1.1rem;
  height: 1.1rem;
  margin: 0.15rem 0 0;
  padding: 0;
  accent-color: var(--accent);
}

.fresh {
  width: 100%;
}
</style>
