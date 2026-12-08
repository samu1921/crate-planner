<script setup lang="ts">
import { Plus, Trash2 } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useRemove } from '../components/assortment/remove.js';
import { useServerError } from '../composables/useServerError.js';
import { emptyEventForm, formFromEvent, toEventInput } from '../components/events/eventForm.js';
import EventFields from '../components/events/EventFields.vue';
import NewEditionDialog from '../components/events/NewEditionDialog.vue';
import EditionStatusBadge from '../components/ui/EditionStatusBadge.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiAlert from '../components/ui/UiAlert.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiSection from '../components/ui/UiSection.vue';
import UiTable from '../components/ui/UiTable.vue';
import { useAsync } from '../composables/useAsync.js';
import { useDirtyGuard } from '../composables/useDirtyGuard.js';
import { useFormat } from '../composables/useFormat.js';
import { useNotify } from '../composables/useNotify.js';
import { useTitle } from '../composables/useTitle.js';
import * as eventsApi from '../lib/api/events.js';
import { useAssortmentStore } from '../stores/assortment.js';
import { useAuthStore } from '../stores/auth.js';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { date } = useFormat();
const auth = useAuthStore();
const store = useAssortmentStore();
const notify = useNotify();
const remove = useRemove();
const server = useServerError({ nameTaken: 'name', referenceCycle: 'reference' }, () => ({ name: t('events.fields.name') }));

const id = computed(() => String(route.params.id));
const state = useAsync(async () => {
  const [one, all] = await Promise.all([eventsApi.getEvent(id.value), eventsApi.listEvents({ includeInactive: true }), store.ensure()]);
  return { event: one.event, all: all.events };
});
watch(id, () => void state.run());

const event = computed(() => state.data.value?.event);
useTitle(() => event.value?.name ?? t('nav.event'));

const form = ref(emptyEventForm());
const snapshot = ref('');
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => JSON.stringify(form.value) !== snapshot.value);
useDirtyGuard(dirty);

// Fill the form when the event arrives (and again after a save or a reload: the server's view wins)
watch(event, (loaded) => {
  if (!loaded) return;
  form.value = formFromEvent(loaded);
  snapshot.value = JSON.stringify(form.value);
  submitted.value = false;
});

const nameError = computed(() => server.field('name') ?? (submitted.value && !form.value.name.trim() ? t('events.nameRequired') : undefined));

async function save() {
  submitted.value = true;
  if (nameError.value || !event.value) return;
  busy.value = true;
  server.clear();
  try {
    await eventsApi.updateEvent(event.value.id, toEventInput(form.value));
    await state.run();
    notify.success('events.saved');
  } catch (e) {
    server.error.value = e;
  } finally {
    busy.value = false;
  }
}

const editionColumns = computed(() => [
  { key: 'year', label: t('events.editions.year'), rowHeader: true },
  { key: 'eventDate', label: t('events.editions.date') },
  { key: 'status', label: t('events.editions.status') },
  { key: 'orderNumber', label: t('events.editions.orderNumber') },
]);
/** The next year after the newest edition, else this year */
const suggestedYear = computed(() => (event.value?.editions[0] ? event.value.editions[0].year + 1 : new Date().getFullYear()));
const newEditionOpen = ref(false);

async function deleteEvent() {
  if (!event.value) return;
  const name = event.value.name;
  const done = await remove({
    title: t('events.deleteTitle', { name }),
    message: t('events.deleteMessage'),
    success: { key: 'events.deleted', params: { name } },
    inUse: { key: 'events.inUse', params: { name } },
    action: () => eventsApi.deleteEvent(id.value),
  });
  if (done) {
    // The event is gone: do not ask about unsaved changes of its form
    form.value = formFromEvent(event.value);
    await router.push({ name: 'events' });
  }
}
</script>

<template>
  <div class="page">
    <PageHeader :title="event?.name ?? t('nav.event')" :back="{ name: 'events' }" :back-label="t('events.backToList')">
      <template v-if="event && !event.active" #meta><UiBadge>{{ t('events.inactive') }}</UiBadge></template>
      <template v-if="event" #actions>
        <UiButton v-if="auth.canEdit" @click="newEditionOpen = true"><template #icon><Plus aria-hidden="true" /></template>{{ t('events.newEdition.open') }}</UiButton>
        <UiButton v-if="auth.isAdmin" variant="danger" @click="deleteEvent"><template #icon><Trash2 aria-hidden="true" /></template>{{ t('common.delete') }}</UiButton>
      </template>
    </PageHeader>
    <UiLoadState :loading="state.loading.value" :error="state.error.value" :ready="state.loaded.value" @retry="state.retry">
      <template v-if="event && state.data.value">
        <UiSection :title="t('events.defaults.title')" :description="t('events.defaults.description')">
          <form class="stack" novalidate @submit.prevent="save">
            <UiAlert v-if="server.general()" variant="error">{{ server.general() }}</UiAlert>
            <fieldset class="plain" :disabled="!auth.canEdit">
              <legend class="visually-hidden">{{ t('events.defaults.title') }}</legend>
              <EventFields v-model="form" :events="state.data.value.all" :self-id="event.id" :errors="{ name: nameError, reference: server.field('reference') }" />
            </fieldset>
            <div v-if="auth.canEdit" class="cluster end">
              <UiButton type="submit" :loading="busy" :disabled="!dirty">{{ t('common.save') }}</UiButton>
            </div>
          </form>
        </UiSection>
        <UiSection :title="t('events.editions.title')">
          <p v-if="event.editions.length === 0" class="muted">{{ t('events.editions.empty') }}</p>
          <UiTable v-else :columns="editionColumns" :rows="event.editions" row-key="editionId" :caption="t('events.editions.caption', { name: event.name })">
            <template #cell-year="{ row }">
              <RouterLink :to="{ name: 'edition', params: { id: row.editionId } }">{{ row.year }}</RouterLink>
            </template>
            <template #cell-eventDate="{ row }">
              <template v-if="row.eventDate">{{ date(row.eventDate) }}</template>
              <span v-else class="muted">–</span>
            </template>
            <template #cell-status="{ row }"><EditionStatusBadge :status="row.status" /></template>
            <template #cell-orderNumber="{ row }">
              <span v-if="row.orderNumber" class="nowrap">{{ row.orderNumber }}</span>
              <span v-else class="muted">–</span>
            </template>
          </UiTable>
        </UiSection>
        <NewEditionDialog v-model:open="newEditionOpen" :event-id="event.id" :event-name="event.name" :suggested-year="suggestedYear" />
      </template>
    </UiLoadState>
  </div>
</template>

<style scoped>
.plain {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
</style>
