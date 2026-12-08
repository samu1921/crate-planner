<script setup lang="ts">
import { Plus } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import EventDialog from '../components/events/EventDialog.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiTable from '../components/ui/UiTable.vue';
import { useAsync } from '../composables/useAsync.js';
import { useFormat } from '../composables/useFormat.js';
import * as eventsApi from '../lib/api/events.js';
import { useAssortmentStore } from '../stores/assortment.js';
import { useAuthStore } from '../stores/auth.js';

const { t } = useI18n();
const { integer } = useFormat();
const auth = useAuthStore();
const store = useAssortmentStore();
const state = useAsync(async () => {
  // Suppliers feed the create dialog; the list itself needs only the events
  const [list] = await Promise.all([eventsApi.listEvents({ includeInactive: true }), store.ensure()]);
  return list.events;
});

const rows = computed(() => [...(state.data.value ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
const columns = computed(() => [
  { key: 'name', label: t('events.fields.name'), rowHeader: true },
  { key: 'referenceEvent', label: t('events.fields.referenceEvent') },
  { key: 'defaultSupplier', label: t('events.fields.defaultSupplier') },
  { key: 'defaultLocation', label: t('events.fields.defaultLocation') },
  { key: 'editions', label: t('events.list.editions') },
  { key: 'active', label: t('events.list.status') },
]);

/** Newest year first, as the server sends them */
const years = (editions: { year: number }[]) => editions.map((e) => String(e.year)).join(', ');

const dialogOpen = ref(false);
</script>

<template>
  <div class="page">
    <PageHeader :title="t('events.title')" :subtitle="t('events.subtitle')">
      <template v-if="auth.canEdit" #actions>
        <UiButton @click="dialogOpen = true"><template #icon><Plus aria-hidden="true" /></template>{{ t('events.add') }}</UiButton>
      </template>
    </PageHeader>
    <UiLoadState :loading="state.loading.value" :error="state.error.value" :ready="state.loaded.value" @retry="state.retry">
      <UiEmptyState v-if="rows.length === 0" :title="t('events.emptyTitle')" :description="auth.canEdit ? t('events.emptyDescription') : undefined" />
      <UiTable v-else :columns="columns" :rows="rows" row-key="id" :caption="t('events.list.caption')">
        <template #cell-name="{ row }">
          <RouterLink :to="{ name: 'event', params: { id: row.id } }">{{ row.name }}</RouterLink>
        </template>
        <template #cell-referenceEvent="{ row }">
          <template v-if="row.referenceEvent">{{ row.referenceEvent }}</template>
          <span v-else class="muted">–</span>
        </template>
        <template #cell-defaultSupplier="{ row }">
          <template v-if="row.defaultSupplier">{{ row.defaultSupplier }}</template>
          <span v-else class="muted">–</span>
        </template>
        <template #cell-defaultLocation="{ row }">
          <template v-if="row.defaultLocation">{{ row.defaultLocation }}</template>
          <span v-else class="muted">–</span>
        </template>
        <template #cell-editions="{ row }">
          <template v-if="row.editions.length > 0">
            {{ t('events.list.editionCount', { count: integer(row.editions.length) }, row.editions.length) }}
            <span class="muted nowrap">({{ years(row.editions) }})</span>
          </template>
          <span v-else class="muted">{{ t('events.list.noEditions') }}</span>
        </template>
        <template #cell-active="{ row }">
          <UiBadge :tone="row.active ? 'success' : 'neutral'">{{ row.active ? t('events.active') : t('events.inactive') }}</UiBadge>
        </template>
      </UiTable>
    </UiLoadState>
    <EventDialog v-model:open="dialogOpen" :events="rows" />
  </div>
</template>
