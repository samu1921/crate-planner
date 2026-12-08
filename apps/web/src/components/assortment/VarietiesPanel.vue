<script setup lang="ts">
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Variety } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import { useAuthStore } from '../../stores/auth.js';
import UiBadge from '../ui/UiBadge.vue';
import UiButton from '../ui/UiButton.vue';
import UiEmptyState from '../ui/UiEmptyState.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiSection from '../ui/UiSection.vue';
import UiTable from '../ui/UiTable.vue';
import { useRemove } from './remove.js';
import VarietyDialog from './VarietyDialog.vue';

const { t, n } = useI18n();
const { integer } = useFormat();
const store = useAssortmentStore();
const auth = useAuthStore();
const notify = useNotify();
const remove = useRemove();

const groups = computed(() =>
  [...store.categories]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((category) => ({ category, varieties: [...store.varietiesOf(category.id)].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)) })),
);
const columns = computed(() => [
  { key: 'name', label: t('assortment.varieties.name'), rowHeader: true },
  { key: 'substitute', label: t('assortment.varieties.substitute') },
  { key: 'articles', label: t('assortment.varieties.articles'), align: 'end' as const },
  { key: 'active', label: t('assortment.varieties.status') },
  ...(auth.canEdit ? [{ key: 'actions', label: t('common.actions'), labelHidden: true, align: 'end' as const }] : []),
]);

const dialogOpen = ref(false);
const editing = ref<Variety | null>(null);
const presetCategory = ref<string | undefined>();
function openDialog(variety: Variety | null, categoryId?: string) {
  editing.value = variety;
  presetCategory.value = categoryId;
  dialogOpen.value = true;
}

/** Renumbers the category's varieties 10, 20, 30 … after the move (like categories), sending only rows whose number changes. */
async function move(list: Variety[], variety: Variety, direction: -1 | 1) {
  const items = [...list];
  const index = items.indexOf(variety);
  const target = index + direction;
  if (target < 0 || target >= items.length) return;
  [items[index], items[target]] = [items[target]!, items[index]!];
  try {
    await store.run(async () => {
      for (const [i, item] of items.entries()) {
        if (item.sortOrder !== (i + 1) * 10) await assortmentApi.updateVariety(item.id, { sortOrder: (i + 1) * 10 });
      }
    });
  } catch (e) {
    notify.error(e);
  }
}

const removeVariety = (variety: Variety) =>
  remove({
    title: t('assortment.varieties.deleteTitle', { name: variety.name }),
    message: t('assortment.varieties.deleteMessage'),
    success: { key: 'assortment.varieties.deleted', params: { name: variety.name } },
    inUse: { key: 'assortment.varieties.inUse', params: { name: variety.name } },
    action: () => store.run(() => assortmentApi.deleteVariety(variety.id)),
  });
</script>

<template>
  <div class="stack-lg">
    <div class="cluster between">
      <p class="muted small intro">{{ t('assortment.varieties.intro') }}</p>
      <UiButton v-if="auth.canEdit" :disabled="store.categories.length === 0" @click="openDialog(null)">
        <template #icon><Plus aria-hidden="true" /></template>{{ t('assortment.varieties.add') }}
      </UiButton>
    </div>
    <UiEmptyState v-if="store.categories.length === 0" :title="t('assortment.varieties.noCategoriesTitle')" :description="t('assortment.varieties.noCategoriesDescription')" />
    <UiSection v-for="group in groups" :key="group.category.id" :title="group.category.name">
      <template v-if="auth.canEdit" #actions>
        <UiButton variant="ghost" size="sm" @click="openDialog(null, group.category.id)">
          <template #icon><Plus aria-hidden="true" /></template>{{ t('assortment.varieties.addTo', { category: group.category.name }) }}
        </UiButton>
      </template>
      <p v-if="group.varieties.length === 0" class="muted">{{ t('assortment.varieties.emptyGroup') }}</p>
      <UiTable v-else :columns="columns" :rows="group.varieties" row-key="id" :caption="t('assortment.varieties.caption', { category: group.category.name })">
        <template #cell-substitute="{ row }">
          <span v-if="row.substitute">{{ row.substitute }} <span class="muted nowrap">× {{ n(row.substituteFactor, { maximumFractionDigits: 2 }) }}</span></span>
          <span v-else class="muted">{{ t('assortment.varieties.noSubstitute') }}</span>
        </template>
        <template #cell-articles="{ row }">
          <span class="num">{{ integer(store.articlesOf(row.id).length) }}</span>
        </template>
        <template #cell-active="{ row }">
          <UiBadge :tone="row.active ? 'success' : 'neutral'">{{ row.active ? t('assortment.active') : t('assortment.inactive') }}</UiBadge>
        </template>
        <template #cell-actions="{ row }">
          <div class="cluster end">
            <template v-if="group.varieties.length > 1">
              <UiIconButton :label="t('assortment.varieties.moveUp', { name: row.name })" :disabled="group.varieties[0] === row" @click="move(group.varieties, row, -1)"><ArrowUp aria-hidden="true" /></UiIconButton>
              <UiIconButton :label="t('assortment.varieties.moveDown', { name: row.name })" :disabled="group.varieties[group.varieties.length - 1] === row" @click="move(group.varieties, row, 1)"><ArrowDown aria-hidden="true" /></UiIconButton>
            </template>
            <UiIconButton :label="t('assortment.varieties.editLabel', { name: row.name })" @click="openDialog(row)"><Pencil aria-hidden="true" /></UiIconButton>
            <UiIconButton v-if="auth.isAdmin" variant="danger" :label="t('assortment.varieties.deleteLabel', { name: row.name })" @click="removeVariety(row)"><Trash2 aria-hidden="true" /></UiIconButton>
          </div>
        </template>
      </UiTable>
    </UiSection>
    <VarietyDialog v-model:open="dialogOpen" :variety="editing" :category-id="presetCategory" />
  </div>
</template>

<style scoped>
.intro {
  flex: 1 1 18rem;
  margin: 0;
}
</style>
