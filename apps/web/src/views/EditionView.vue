<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import EditionActions from '../components/edition/EditionActions.vue';
import EditionFactsForm from '../components/edition/EditionFactsForm.vue';
import HistoryTable from '../components/edition/HistoryTable.vue';
import InvoiceStatusCard from '../components/edition/InvoiceStatusCard.vue';
import OrderLinesCard from '../components/edition/OrderLinesCard.vue';
import SuggestionPanel from '../components/edition/SuggestionPanel.vue';
import EditionStatusBadge from '../components/ui/EditionStatusBadge.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiAlert from '../components/ui/UiAlert.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiSkeleton from '../components/ui/UiSkeleton.vue';
import { useAsync } from '../composables/useAsync.js';
import { useDirtyGuard } from '../composables/useDirtyGuard.js';
import { useFormat } from '../composables/useFormat.js';
import { useTitle } from '../composables/useTitle.js';
import { editions } from '../lib/api/index.js';
import { ApiError } from '../lib/http.js';
import { useAssortmentStore } from '../stores/assortment.js';
import { useAuthStore } from '../stores/auth.js';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const format = useFormat();
const assortment = useAssortmentStore();

const editionId = computed(() => String(route.params.id));
const edition = useAsync((id: string) => editions.getEdition(id), { immediate: false });
const reload = () => edition.run(editionId.value);
watch(editionId, () => void reload(), { immediate: true });
// Articles and suppliers feed the line picker, the supplier select and the suggestion options
void assortment.ensure().catch(() => undefined);

const data = computed(() => edition.data.value);
const notFound = computed(() => edition.error.value instanceof ApiError && edition.error.value.code === 'notFound');

useTitle(() => (data.value ? `${data.value.event} ${data.value.year}` : t('nav.edition')));

const factsDirty = ref(false);
const linesDirty = ref(false);
useDirtyGuard(() => factsDirty.value || linesDirty.value);

const linesCard = ref<InstanceType<typeof OrderLinesCard> | null>(null);
async function applied() {
  await reload();
  linesCard.value?.reset();
}

const canEdit = computed(() => auth.canEdit);
const subtitle = computed(() => (data.value?.eventDate ? format.date(data.value.eventDate) : undefined));
</script>

<template>
  <div class="page stack-lg">
    <UiAlert v-if="notFound" variant="error">
      {{ t('edition.notFound') }}
      <template #actions><UiButton size="sm" variant="secondary" :to="{ name: 'dashboard' }">{{ t('common.notFound.home') }}</UiButton></template>
    </UiAlert>
    <UiLoadState v-else :loading="edition.loading.value" :error="edition.error.value" :ready="Boolean(data)" @retry="reload">
      <template #skeleton><UiSkeleton :lines="8" /></template>
      <template v-if="data">
        <PageHeader :title="`${data.event} ${data.year}`" :subtitle="subtitle" :back="{ name: 'dashboard' }" :back-label="t('edition.back')">
          <template #meta>
            <EditionStatusBadge :status="data.status" />
            <UiBadge v-if="data.orderNumber" tone="neutral">{{ t('edition.orderNumber', { number: data.orderNumber }) }}</UiBadge>
          </template>
          <template #actions>
            <EditionActions :edition="data" :can-edit="canEdit" :is-admin="auth.isAdmin" :dirty="factsDirty || linesDirty" @changed="reload" @deleted="router.push({ name: 'dashboard' })" />
          </template>
        </PageHeader>

        <UiAlert v-if="data.orderAssumed" variant="info">{{ t('edition.orderAssumed') }}</UiAlert>

        <OrderLinesCard ref="linesCard" :edition="data" :can-edit="canEdit" @saved="reload" @dirty="linesDirty = $event" />
        <SuggestionPanel :edition="data" :can-edit="canEdit" :lines-dirty="linesDirty" @applied="applied" />
        <EditionFactsForm :edition="data" :can-edit="canEdit" @saved="reload" @reload="reload" @dirty="factsDirty = $event" />
        <InvoiceStatusCard :edition="data" :can-edit="canEdit" />
        <HistoryTable :edition-id="data.editionId" :event-id="data.eventId" :refresh-key="data.status" />
      </template>
    </UiLoadState>
  </div>
</template>
