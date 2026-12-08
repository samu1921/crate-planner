<script setup lang="ts">
import { packageLabel as generatedLabel, type Locale } from '@crate-planner/domain';
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useNotify } from '../../composables/useNotify.js';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Article } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import { parseLitres } from './articleLabel.js';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';

/**
 * Create (`article` null) or edit an article: what is ordered and invoiced. The volume is typed in litres and sent as
 * millilitres; the package label field shows the generated label as its placeholder.
 */
const props = defineProps<{ article: Article | null; supplierId?: string; varietyId?: string }>();
const open = defineModel<boolean>('open', { default: false });
const { t, n, locale } = useI18n();
const store = useAssortmentStore();
const notify = useNotify();
const server = useServerError({ nameTaken: 'name' }, () => ({
  name: t('assortment.articles.name'),
  volumeMl: t('assortment.articles.volume'),
  unitsPerPackage: t('assortment.articles.unitsPerPackage'),
  supplierArticleNo: t('assortment.articles.articleNo'),
  packageLabel: t('assortment.articles.packageLabel'),
}));

const litresText = (ml: number) => n(ml / 1000, { maximumFractionDigits: 3, useGrouping: false });

const form = reactive({ name: '', supplierId: '', varietyId: '', supplierArticleNo: '', litres: '', unitsPerPackage: 12 as number | null, packageLabel: '', active: true });
const snapshot = ref('');
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    const a = props.article;
    form.name = a?.name ?? '';
    form.supplierId = a?.supplierId ?? props.supplierId ?? '';
    form.varietyId = a?.varietyId ?? props.varietyId ?? '';
    form.supplierArticleNo = a?.supplierArticleNo ?? '';
    form.litres = a ? litresText(a.volumeMl) : '';
    form.unitsPerPackage = a?.unitsPerPackage ?? 12;
    form.packageLabel = a?.customPackageLabel ?? '';
    form.active = a?.active ?? true;
    snapshot.value = JSON.stringify(form);
    submitted.value = false;
    server.clear();
  },
  { immediate: true },
);

const volumeMl = computed(() => parseLitres(form.litres));
const unitsValid = computed(() => form.unitsPerPackage !== null && Number.isInteger(form.unitsPerPackage) && form.unitsPerPackage >= 1 && form.unitsPerPackage <= 1000);
/** What the order sheet shows when no own label is given, so the placeholder answers "what happens if I leave it empty" */
const placeholder = computed(() =>
  volumeMl.value && unitsValid.value ? generatedLabel({ volumeMl: volumeMl.value, unitsPerPackage: form.unitsPerPackage! }, locale.value as Locale) : t('assortment.articles.packageLabelEmptyPlaceholder'),
);

const supplierOptions = computed(() => store.suppliers.map((s) => ({ value: s.id, label: s.name })));
const varietyGroups = computed(() =>
  store.categories.map((c) => ({ category: c, varieties: store.varietiesOf(c.id) })).filter((g) => g.varieties.length > 0),
);

const nameError = computed(() => server.field('name') ?? (submitted.value && !form.name.trim() ? t('assortment.nameRequired') : undefined));
const supplierError = computed(() => (submitted.value && !form.supplierId ? t('assortment.articles.supplierRequired') : undefined));
const varietyError = computed(() => (submitted.value && !form.varietyId ? t('assortment.articles.varietyRequired') : undefined));
const volumeError = computed(() => (submitted.value && (volumeMl.value === null || volumeMl.value < 1 || volumeMl.value > 100000) ? t('assortment.articles.volumeInvalid') : undefined));
const unitsError = computed(() => (submitted.value && !unitsValid.value ? t('assortment.articles.unitsInvalid') : undefined));

async function submit() {
  submitted.value = true;
  if (nameError.value || supplierError.value || varietyError.value || volumeError.value || unitsError.value) return;
  busy.value = true;
  server.clear();
  const input = {
    name: form.name.trim(),
    supplierId: form.supplierId,
    varietyId: form.varietyId,
    supplierArticleNo: form.supplierArticleNo.trim() || null,
    volumeMl: volumeMl.value!,
    unitsPerPackage: form.unitsPerPackage!,
    packageLabel: form.packageLabel.trim() || null,
    active: form.active,
  };
  try {
    await store.run(() => (props.article ? assortmentApi.updateArticle(props.article.id, input) : assortmentApi.createArticle(input)));
    notify.success(t(props.article ? 'assortment.articles.updated' : 'assortment.articles.created', { name: input.name }));
    open.value = false;
  } catch (e) {
    server.error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiFormDialog
    v-model:open="open"
    :title="article ? t('assortment.articles.editTitle') : t('assortment.articles.createTitle')"
    :dirty="dirty"
    :busy="busy"
    :error="server.general()"
    :submit-label="article ? t('common.save') : t('common.create')"
    @submit="submit"
  >
    <UiField :label="t('assortment.articles.name')" :error="nameError" required>
      <UiInput v-model="form.name" maxlength="200" data-autofocus autocomplete="off" />
    </UiField>
    <div class="grid-2">
      <UiField :label="t('assortment.articles.supplier')" :error="supplierError" required>
        <UiSelect v-model="form.supplierId" :options="supplierOptions" :placeholder="t('assortment.articles.supplierPlaceholder')" />
      </UiField>
      <UiField :label="t('assortment.articles.articleNo')" :error="server.field('supplierArticleNo')">
        <UiInput v-model="form.supplierArticleNo" maxlength="50" autocomplete="off" />
      </UiField>
    </div>
    <UiField :label="t('assortment.articles.variety')" :error="varietyError" required>
      <UiSelect v-model="form.varietyId" :placeholder="t('assortment.articles.varietyPlaceholder')">
        <optgroup v-for="group in varietyGroups" :key="group.category.id" :label="group.category.name">
          <option v-for="v in group.varieties" :key="v.id" :value="v.id">{{ v.name }}</option>
        </optgroup>
      </UiSelect>
    </UiField>
    <div class="grid-2">
      <UiField :label="t('assortment.articles.volume')" :hint="t('assortment.articles.volumeHint')" :error="volumeError" required>
        <UiInput v-model="form.litres" inputmode="decimal" autocomplete="off" :placeholder="n(0.5, { maximumFractionDigits: 2 })" />
      </UiField>
      <UiField :label="t('assortment.articles.unitsPerPackage')" :hint="t('assortment.articles.unitsHint')" :error="unitsError" required>
        <UiInput v-model="form.unitsPerPackage" type="number" min="1" max="1000" step="1" />
      </UiField>
    </div>
    <UiField :label="t('assortment.articles.packageLabel')" :hint="t('assortment.articles.packageLabelHint')">
      <UiInput v-model="form.packageLabel" maxlength="50" :placeholder="placeholder" autocomplete="off" />
    </UiField>
    <UiCheckbox v-model="form.active" :label="t('assortment.articles.active')" :hint="t('assortment.articles.activeHint')" />
  </UiFormDialog>
</template>
