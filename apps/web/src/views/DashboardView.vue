<script setup lang="ts">
import { CalendarPlus } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import EditionCard from '../components/dashboard/EditionCard.vue';
import NewEditionDialog from '../components/dashboard/NewEditionDialog.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiSkeleton from '../components/ui/UiSkeleton.vue';
import { useAsync } from '../composables/useAsync.js';
import { useTitle } from '../composables/useTitle.js';
import { editions, type EditionListItem } from '../lib/api/index.js';
import { useAuthStore } from '../stores/auth.js';

const { t } = useI18n();
const auth = useAuthStore();
const router = useRouter();
useTitle(() => t('dashboard.title'));

const list = useAsync(() => editions.listEditions());
const showNew = ref(false);

/** The day as `YYYY-MM-DD` on this device: only used to flag events that have passed */
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

const all = computed<EditionListItem[]>(() => list.data.value?.editions ?? []);
// Open editions by event date (undated ones last), settled ones newest first
const open = computed(() =>
  all.value
    .filter((e) => e.status !== 'settled')
    .sort((a, b) => (a.eventDate ?? '9999').localeCompare(b.eventDate ?? '9999') || a.event.localeCompare(b.event)),
);
const settled = computed(() => all.value.filter((e) => e.status === 'settled').sort((a, b) => b.year - a.year || (b.eventDate ?? '').localeCompare(a.eventDate ?? '')));

const openNew = () => (showNew.value = true);
const goTo = (id: string) => router.push({ name: 'edition', params: { id } });
</script>

<template>
  <div class="page stack-lg">
    <PageHeader :title="t('dashboard.title')" :subtitle="t('dashboard.subtitle')">
      <template v-if="auth.canEdit" #actions>
        <UiButton @click="openNew"><template #icon><CalendarPlus aria-hidden="true" /></template>{{ t('dashboard.newEdition') }}</UiButton>
      </template>
    </PageHeader>

    <UiLoadState :loading="list.loading.value" :error="list.error.value" :ready="list.loaded.value" @retry="list.retry">
      <template #skeleton><UiSkeleton :lines="6" /></template>

      <UiEmptyState v-if="all.length === 0" :title="t('dashboard.empty.title')" :description="auth.canEdit ? t('dashboard.empty.description') : t('dashboard.empty.viewer')">
        <template v-if="auth.canEdit" #actions>
          <UiButton :to="{ name: 'events' }">{{ t('dashboard.empty.toEvents') }}</UiButton>
          <UiButton variant="secondary" @click="openNew">{{ t('dashboard.newEdition') }}</UiButton>
        </template>
      </UiEmptyState>

      <template v-else>
        <section aria-labelledby="open-heading" class="stack">
          <h2 id="open-heading">{{ t('dashboard.open.title') }}</h2>
          <p v-if="open.length === 0" class="muted">{{ t('dashboard.open.none') }}</p>
          <div v-else class="cards">
            <EditionCard v-for="edition in open" :key="edition.editionId" :edition="edition" :today="today" />
          </div>
        </section>

        <details v-if="settled.length > 0" class="settled">
          <summary>{{ t('dashboard.settled.title', { count: settled.length }, settled.length) }}</summary>
          <div class="cards">
            <EditionCard v-for="edition in settled" :key="edition.editionId" :edition="edition" :today="today" />
          </div>
        </details>
      </template>
    </UiLoadState>

    <NewEditionDialog v-model:open="showNew" @created="goTo" />
  </div>
</template>

<style scoped>
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
  gap: var(--space-3);
}

summary {
  margin-bottom: var(--space-3);
  font-weight: 600;
  cursor: pointer;
}
</style>
