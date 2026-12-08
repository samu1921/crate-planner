<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import InvoiceEntryForm from '../components/invoice/InvoiceEntryForm.vue';
import InvoiceReview from '../components/invoice/InvoiceReview.vue';
import EditionStatusBadge from '../components/ui/EditionStatusBadge.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiAlert from '../components/ui/UiAlert.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiSkeleton from '../components/ui/UiSkeleton.vue';
import { useAsync } from '../composables/useAsync.js';
import { useDirtyGuard } from '../composables/useDirtyGuard.js';
import { useTitle } from '../composables/useTitle.js';
import { editions, invoices, type EditionDetail, type Invoice, type InvoiceApplied } from '../lib/api/index.js';
import { ApiError } from '../lib/http.js';
import { useAssortmentStore } from '../stores/assortment.js';
import { useAuthStore } from '../stores/auth.js';

const { t } = useI18n();
const route = useRoute();
const auth = useAuthStore();
const assortment = useAssortmentStore();

const editionId = computed(() => String(route.params.id));

/** The edition and its invoice (`null` while none was recorded) */
interface Loaded {
  edition: EditionDetail;
  invoice: Invoice | null;
}
const page = useAsync(
  async (id: string): Promise<Loaded> => {
    const [edition, invoice] = await Promise.all([
      editions.getEdition(id),
      invoices.getInvoice(id).catch((e: unknown) => {
        if (e instanceof ApiError && e.code === 'notFound') return null;
        throw e;
      }),
    ]);
    return { edition, invoice };
  },
  { immediate: false },
);
const reload = () => page.run(editionId.value);
watch(editionId, () => void reload(), { immediate: true });
void assortment.ensure().catch(() => undefined);

const edition = computed(() => page.data.value?.edition);
const invoice = computed(() => page.data.value?.invoice ?? null);
const notFound = computed(() => page.error.value instanceof ApiError && page.error.value.code === 'notFound');
useTitle(() => (edition.value ? `${t('nav.invoice')}: ${edition.value.event} ${edition.value.year}` : t('nav.invoice')));

const replacing = ref(false);
const entryDirty = ref(false);
const reviewDirty = ref(false);
useDirtyGuard(() => entryDirty.value || reviewDirty.value);

const showEntry = computed(() => auth.canEdit && (replacing.value || !invoice.value));

function setInvoice(next: Invoice) {
  if (page.data.value) page.data.value = { ...page.data.value, invoice: next };
}
async function recorded(next: Invoice) {
  replacing.value = false;
  entryDirty.value = false;
  setInvoice(next);
  await reload();
}
async function applied(result: InvoiceApplied) {
  setInvoice(result);
  await reload();
}
</script>

<template>
  <div class="page stack-lg">
    <UiAlert v-if="notFound" variant="error">
      {{ t('edition.notFound') }}
      <template #actions><UiButton size="sm" variant="secondary" :to="{ name: 'dashboard' }">{{ t('common.notFound.home') }}</UiButton></template>
    </UiAlert>
    <UiLoadState v-else :loading="page.loading.value" :error="page.error.value" :ready="Boolean(edition)" @retry="reload">
      <template #skeleton><UiSkeleton :lines="8" /></template>
      <template v-if="edition">
        <PageHeader :title="t('invoice.title', { edition: `${edition.event} ${edition.year}` })" :back="{ name: 'edition', params: { id: edition.editionId } }" :back-label="t('invoice.back')">
          <template #meta><EditionStatusBadge :status="edition.status" /></template>
        </PageHeader>

        <InvoiceEntryForm v-if="showEntry" :edition-id="edition.editionId" :replacing="replacing" @recorded="recorded" @cancel="replacing = false" @dirty="entryDirty = $event" />
        <UiEmptyState v-else-if="!invoice" :title="t('invoice.none.title')" :description="t('invoice.none.viewer')" />
        <InvoiceReview v-else :invoice="invoice" :edition="edition" :can-edit="auth.canEdit" @update:invoice="setInvoice" @applied="applied" @rerecord="replacing = true" @refresh="reload" @dirty="reviewDirty = $event" />
      </template>
    </UiLoadState>
  </div>
</template>
