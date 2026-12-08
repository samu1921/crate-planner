<script setup lang="ts">
import { Pencil, Plus, Trash2 } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Supplier } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import { useAuthStore } from '../../stores/auth.js';
import UiButton from '../ui/UiButton.vue';
import UiEmptyState from '../ui/UiEmptyState.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiTable from '../ui/UiTable.vue';
import { useRemove } from './remove.js';
import SupplierDialog from './SupplierDialog.vue';

const { t } = useI18n();
const store = useAssortmentStore();
const auth = useAuthStore();
const remove = useRemove();

const sorted = computed(() => [...store.suppliers].sort((a, b) => a.name.localeCompare(b.name)));
const columns = computed(() => [
  { key: 'name', label: t('assortment.suppliers.name'), rowHeader: true },
  { key: 'contactPerson', label: t('assortment.suppliers.contactPerson') },
  { key: 'phone', label: t('assortment.suppliers.phone') },
  { key: 'email', label: t('assortment.suppliers.email') },
  { key: 'address', label: t('assortment.suppliers.address') },
  ...(auth.canEdit ? [{ key: 'actions', label: t('common.actions'), labelHidden: true, align: 'end' as const }] : []),
]);

const dialogOpen = ref(false);
const editing = ref<Supplier | null>(null);
function openDialog(supplier: Supplier | null) {
  editing.value = supplier;
  dialogOpen.value = true;
}

const removeSupplier = (supplier: Supplier) =>
  remove({
    title: t('assortment.suppliers.deleteTitle', { name: supplier.name }),
    message: t('assortment.suppliers.deleteMessage'),
    success: { key: 'assortment.suppliers.deleted', params: { name: supplier.name } },
    inUse: { key: 'assortment.suppliers.inUse', params: { name: supplier.name } },
    action: () => store.run(() => assortmentApi.deleteSupplier(supplier.id)),
  });
</script>

<template>
  <div class="stack">
    <div v-if="auth.canEdit" class="cluster end">
      <UiButton @click="openDialog(null)"><template #icon><Plus aria-hidden="true" /></template>{{ t('assortment.suppliers.add') }}</UiButton>
    </div>
    <UiEmptyState v-if="sorted.length === 0" :title="t('assortment.suppliers.emptyTitle')" :description="auth.canEdit ? t('assortment.suppliers.emptyDescription') : undefined" />
    <UiTable v-else :columns="columns" :rows="sorted" row-key="id" :caption="t('assortment.suppliers.caption')">
      <template #cell-contactPerson="{ row }">
        <template v-if="row.contactPerson">{{ row.contactPerson }}</template>
        <span v-else class="muted">–</span>
      </template>
      <template #cell-phone="{ row }">
        <span v-if="row.phone" class="nowrap">{{ row.phone }}</span>
        <span v-else class="muted">–</span>
      </template>
      <template #cell-address="{ row }">
        <span v-if="row.address" class="pre-line">{{ row.address }}</span>
        <span v-else class="muted">–</span>
      </template>
      <template #cell-email="{ row }">
        <a v-if="row.email" :href="`mailto:${row.email}`">{{ row.email }}</a>
        <span v-else class="muted">–</span>
      </template>
      <template #cell-actions="{ row }">
        <div class="cluster end">
          <UiIconButton :label="t('assortment.suppliers.editLabel', { name: row.name })" @click="openDialog(row)"><Pencil aria-hidden="true" /></UiIconButton>
          <UiIconButton v-if="auth.isAdmin" variant="danger" :label="t('assortment.suppliers.deleteLabel', { name: row.name })" @click="removeSupplier(row)"><Trash2 aria-hidden="true" /></UiIconButton>
        </div>
      </template>
    </UiTable>
    <SupplierDialog v-model:open="dialogOpen" :supplier="editing" />
  </div>
</template>

<style scoped>
.pre-line {
  white-space: pre-line;
}
</style>
