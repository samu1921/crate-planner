<script setup lang="ts">
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Category } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import { useAuthStore } from '../../stores/auth.js';
import UiButton from '../ui/UiButton.vue';
import UiEmptyState from '../ui/UiEmptyState.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiTable from '../ui/UiTable.vue';
import CategoryDialog from './CategoryDialog.vue';
import { useRemove } from './remove.js';

const { t } = useI18n();
const { percent, integer } = useFormat();
const store = useAssortmentStore();
const auth = useAuthStore();
const notify = useNotify();
const remove = useRemove();

const sorted = computed(() => [...store.categories].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)));
const columns = computed(() => [
  { key: 'name', label: t('assortment.categories.name'), rowHeader: true },
  { key: 'bufferPercent', label: t('assortment.categories.bufferPercent'), align: 'end' as const },
  { key: 'varieties', label: t('assortment.categories.varieties'), align: 'end' as const },
  ...(auth.canEdit ? [{ key: 'actions', label: t('common.actions'), labelHidden: true, align: 'end' as const }] : []),
]);

const dialogOpen = ref(false);
const editing = ref<Category | null>(null);
function openDialog(category: Category | null) {
  editing.value = category;
  dialogOpen.value = true;
}

/**
 * Rewrites the sort order as 10, 20, 30 … after the move, so ties and gaps in old data cannot make a move do nothing.
 * Only the rows whose number changes are sent.
 */
async function move(category: Category, direction: -1 | 1) {
  const list = [...sorted.value];
  const index = list.indexOf(category);
  const target = index + direction;
  if (target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target]!, list[index]!];
  try {
    await store.run(async () => {
      for (const [i, item] of list.entries()) {
        if (item.sortOrder !== (i + 1) * 10) await assortmentApi.updateCategory(item.id, { sortOrder: (i + 1) * 10 });
      }
    });
  } catch (e) {
    notify.error(e);
  }
}

const removeCategory = (category: Category) =>
  remove({
    title: t('assortment.categories.deleteTitle', { name: category.name }),
    message: t('assortment.categories.deleteMessage'),
    success: { key: 'assortment.categories.deleted', params: { name: category.name } },
    inUse: { key: 'assortment.categories.inUse', params: { name: category.name } },
    action: () => store.run(() => assortmentApi.deleteCategory(category.id)),
  });
</script>

<template>
  <div class="stack">
    <div v-if="auth.canEdit" class="cluster end">
      <UiButton @click="openDialog(null)"><template #icon><Plus aria-hidden="true" /></template>{{ t('assortment.categories.add') }}</UiButton>
    </div>
    <p class="muted small">{{ t('assortment.categories.intro') }}</p>
    <UiEmptyState v-if="sorted.length === 0" :title="t('assortment.categories.emptyTitle')" :description="auth.canEdit ? t('assortment.categories.emptyDescription') : undefined" />
    <UiTable v-else :columns="columns" :rows="sorted" row-key="id" :caption="t('assortment.categories.caption')">
      <template #cell-bufferPercent="{ row }">
        <span class="num">{{ percent(row.bufferPercent) }}</span>
      </template>
      <template #cell-varieties="{ row }">
        <span class="num">{{ integer(store.varietiesOf(row.id).length) }}</span>
      </template>
      <template #cell-actions="{ row }">
        <div class="cluster end">
          <UiIconButton :label="t('assortment.categories.moveUp', { name: row.name })" :disabled="sorted[0] === row" @click="move(row, -1)"><ArrowUp aria-hidden="true" /></UiIconButton>
          <UiIconButton :label="t('assortment.categories.moveDown', { name: row.name })" :disabled="sorted[sorted.length - 1] === row" @click="move(row, 1)"><ArrowDown aria-hidden="true" /></UiIconButton>
          <UiIconButton :label="t('assortment.categories.editLabel', { name: row.name })" @click="openDialog(row)"><Pencil aria-hidden="true" /></UiIconButton>
          <UiIconButton v-if="auth.isAdmin" variant="danger" :label="t('assortment.categories.deleteLabel', { name: row.name })" @click="removeCategory(row)"><Trash2 aria-hidden="true" /></UiIconButton>
        </div>
      </template>
    </UiTable>
    <CategoryDialog v-model:open="dialogOpen" :category="editing" />
  </div>
</template>
