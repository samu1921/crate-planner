<script setup lang="ts">
import { Pencil, Plus, Trash2 } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Article } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import { useAuthStore } from '../../stores/auth.js';
import UiBadge from '../ui/UiBadge.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiEmptyState from '../ui/UiEmptyState.vue';
import UiField from '../ui/UiField.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiTable from '../ui/UiTable.vue';
import ArticleDialog from './ArticleDialog.vue';
import { useRemove } from './remove.js';

const { t, n } = useI18n();
const { integer, packageLabel } = useFormat();
// Bottle sizes need up to three decimals (0,33 l); the shared litres() rounds to one
const litres = (ml: number) => t('units.litres', { value: n(ml / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 3 }) });
const store = useAssortmentStore();
const auth = useAuthStore();
const remove = useRemove();

const search = ref('');
const supplierId = ref('');
const varietyId = ref('');
const includeInactive = ref(false);

const supplierOptions = computed(() => store.suppliers.map((s) => ({ value: s.id, label: s.name })));
const varietyGroups = computed(() => store.categories.map((c) => ({ category: c, varieties: store.varietiesOf(c.id) })).filter((g) => g.varieties.length > 0));

const rows = computed(() => {
  const needle = search.value.trim().toLocaleLowerCase();
  return store.articles
    .filter((a) => (includeInactive.value || a.active) && (!supplierId.value || a.supplierId === supplierId.value) && (!varietyId.value || a.varietyId === varietyId.value))
    .filter((a) => !needle || [a.name, a.supplierArticleNo ?? '', a.variety, a.supplier].some((text) => text.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => a.variety.localeCompare(b.variety) || a.name.localeCompare(b.name));
});
const filtered = computed(() => Boolean(search.value.trim() || supplierId.value || varietyId.value));

const columns = computed(() => [
  { key: 'name', label: t('assortment.articles.name'), rowHeader: true },
  { key: 'supplierArticleNo', label: t('assortment.articles.articleNo') },
  { key: 'variety', label: t('assortment.articles.variety') },
  { key: 'volumeMl', label: t('assortment.articles.volume'), align: 'end' as const },
  { key: 'unitsPerPackage', label: t('assortment.articles.unitsPerPackage'), align: 'end' as const },
  { key: 'packageLabel', label: t('assortment.articles.packageLabel') },
  { key: 'active', label: t('assortment.articles.status') },
  ...(auth.canEdit ? [{ key: 'actions', label: t('common.actions'), labelHidden: true, align: 'end' as const }] : []),
]);

/** Generated labels follow the current language, an own label is shown as typed */
const labelOf = (article: Article) => article.customPackageLabel ?? packageLabel(article);

const dialogOpen = ref(false);
const editing = ref<Article | null>(null);
function openDialog(article: Article | null) {
  editing.value = article;
  dialogOpen.value = true;
}

const removeArticle = (article: Article) =>
  remove({
    title: t('assortment.articles.deleteTitle', { name: article.name }),
    message: t('assortment.articles.deleteMessage'),
    success: { key: 'assortment.articles.deleted', params: { name: article.name } },
    inUse: { key: 'assortment.articles.inUse', params: { name: article.name } },
    action: () => store.run(() => assortmentApi.deleteArticle(article.id)),
  });
</script>

<template>
  <div class="stack">
    <div class="filters">
      <UiField :label="t('assortment.articles.search')">
        <UiInput v-model="search" type="search" :placeholder="t('assortment.articles.searchPlaceholder')" autocomplete="off" />
      </UiField>
      <UiField :label="t('assortment.articles.supplier')">
        <UiSelect v-model="supplierId" :options="supplierOptions" :placeholder="t('assortment.articles.allSuppliers')" />
      </UiField>
      <UiField :label="t('assortment.articles.variety')">
        <UiSelect v-model="varietyId" :placeholder="t('assortment.articles.allVarieties')">
          <optgroup v-for="group in varietyGroups" :key="group.category.id" :label="group.category.name">
            <option v-for="v in group.varieties" :key="v.id" :value="v.id">{{ v.name }}</option>
          </optgroup>
        </UiSelect>
      </UiField>
      <UiCheckbox v-model="includeInactive" :label="t('assortment.articles.includeInactive')" class="inactive-toggle" />
    </div>
    <div class="cluster between">
      <p class="muted small count" role="status">{{ t('assortment.articles.count', { count: integer(rows.length) }, rows.length) }}</p>
      <UiButton v-if="auth.canEdit" :disabled="store.suppliers.length === 0 || store.varieties.length === 0" @click="openDialog(null)">
        <template #icon><Plus aria-hidden="true" /></template>{{ t('assortment.articles.add') }}
      </UiButton>
    </div>
    <UiEmptyState v-if="rows.length === 0" :title="filtered ? t('assortment.articles.noMatchTitle') : t('assortment.articles.emptyTitle')" :description="filtered ? t('assortment.articles.noMatchDescription') : undefined" />
    <UiTable v-else :columns="columns" :rows="rows" row-key="id" :caption="t('assortment.articles.caption')">
      <template #cell-name="{ row }">
        <span class="name">{{ row.name }}</span>
        <span class="muted small supplier">{{ row.supplier }}</span>
      </template>
      <template #cell-supplierArticleNo="{ row }">
        <span v-if="row.supplierArticleNo" class="nowrap">{{ row.supplierArticleNo }}</span>
        <span v-else class="muted">–</span>
      </template>
      <template #cell-volumeMl="{ row }"><span class="num nowrap">{{ litres(row.volumeMl) }}</span></template>
      <template #cell-unitsPerPackage="{ row }"><span class="num">{{ integer(row.unitsPerPackage) }}</span></template>
      <template #cell-packageLabel="{ row }"><span class="nowrap">{{ labelOf(row) }}</span></template>
      <template #cell-active="{ row }">
        <UiBadge :tone="row.active ? 'success' : 'neutral'">{{ row.active ? t('assortment.active') : t('assortment.inactive') }}</UiBadge>
      </template>
      <template #cell-actions="{ row }">
        <div class="cluster end">
          <UiIconButton :label="t('assortment.articles.editLabel', { name: row.name })" @click="openDialog(row)"><Pencil aria-hidden="true" /></UiIconButton>
          <UiIconButton v-if="auth.isAdmin" variant="danger" :label="t('assortment.articles.deleteLabel', { name: row.name })" @click="removeArticle(row)"><Trash2 aria-hidden="true" /></UiIconButton>
        </div>
      </template>
    </UiTable>
    <ArticleDialog v-model:open="dialogOpen" :article="editing" :supplier-id="supplierId || undefined" :variety-id="varietyId || undefined" />
  </div>
</template>

<style scoped>
.filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--space-3);
  align-items: end;
}

.count {
  margin: 0;
}

.inactive-toggle {
  min-height: var(--control-height);
}

.name {
  display: block;
  font-weight: 600;
}

.supplier {
  display: block;
}
</style>
