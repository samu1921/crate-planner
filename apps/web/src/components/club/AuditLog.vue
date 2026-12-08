<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAsync } from '../../composables/useAsync.js';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import * as auditApi from '../../lib/api/audit.js';
import type { AuditEntry } from '../../lib/api/types.js';
import UiBadge from '../ui/UiBadge.vue';
import UiButton from '../ui/UiButton.vue';
import UiLoadState from '../ui/UiLoadState.vue';
import UiTable from '../ui/UiTable.vue';

/** The newest changes made in the club, from the web app and from Claude; older ones on demand. */
const PAGE_SIZE = 20;
const { t, te } = useI18n();
const { dateTime } = useFormat();
const notify = useNotify();

const entries = ref<AuditEntry[]>([]);
const next = ref<number | null>(null);
const loadingMore = ref(false);
const state = useAsync(async () => {
  const page = await auditApi.listAudit({ limit: PAGE_SIZE });
  entries.value = page.entries;
  next.value = page.next;
  return page;
});

async function loadMore() {
  if (next.value === null) return;
  loadingMore.value = true;
  try {
    const page = await auditApi.listAudit({ limit: PAGE_SIZE, before: next.value });
    entries.value = [...entries.value, ...page.entries];
    next.value = page.next;
  } catch (e) {
    notify.error(e);
  } finally {
    loadingMore.value = false;
  }
}

const columns = computed(() => [
  { key: 'createdAt', label: t('club.audit.when') },
  { key: 'user', label: t('club.audit.user') },
  { key: 'channel', label: t('club.audit.channel') },
  { key: 'action', label: t('club.audit.action'), rowHeader: true },
]);
/** Known actions have a sentence; a new server action still shows up under its technical name */
const actionLabel = (action: string) => (te(`club.audit.actions.${action}`) ? t(`club.audit.actions.${action}`) : action);
</script>

<template>
  <UiLoadState :loading="state.loading.value" :error="state.error.value" :ready="state.loaded.value" @retry="state.retry">
    <p v-if="entries.length === 0" class="muted">{{ t('club.audit.empty') }}</p>
    <div v-else class="stack">
      <UiTable :columns="columns" :rows="entries" row-key="id" :caption="t('club.audit.caption')">
        <template #cell-createdAt="{ row }"><span class="nowrap">{{ dateTime(row.createdAt) }}</span></template>
        <template #cell-user="{ row }">
          <template v-if="row.username">{{ row.username }}</template>
          <span v-else class="muted">{{ t('club.audit.unknownUser') }}</span>
        </template>
        <template #cell-channel="{ row }">
          <UiBadge :tone="row.channel === 'mcp' ? 'info' : 'neutral'">{{ t(`enums.channel.${row.channel}`) }}</UiBadge>
          <span v-if="row.clientId" class="client muted small">{{ row.clientId }}</span>
        </template>
        <template #cell-action="{ row }">{{ actionLabel(row.action) }}</template>
      </UiTable>
      <div v-if="next !== null" class="cluster">
        <UiButton variant="secondary" :loading="loadingMore" @click="loadMore">{{ t('club.audit.loadMore') }}</UiButton>
      </div>
    </div>
  </UiLoadState>
</template>

<style scoped>
.client {
  display: block;
  overflow-wrap: anywhere;
}
</style>
