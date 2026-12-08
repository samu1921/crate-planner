<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useNotify } from '../../composables/useNotify.js';
import { ApiError } from '../../lib/http.js';
import { editions, events as eventsApi, type EventWithEditions } from '../../lib/api/index.js';
import UiAlert from '../ui/UiAlert.vue';
import UiButton from '../ui/UiButton.vue';
import UiDateInput from '../ui/UiDateInput.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/** "New edition": event, year and (optionally) the event date; the server prefills everything else from last year. */
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ created: [editionId: string] }>();
const { t } = useI18n();
const notify = useNotify();

const events = ref<EventWithEditions[]>([]);
const loadFailed = ref<string | null>(null);
const eventId = ref('');
const year = ref<number | null>(null);
const eventDate = ref<string | null>(null);
const saving = ref(false);
const error = ref<string | null>(null);
const existingId = ref<string | null>(null);

const options = computed(() => events.value.map((e) => ({ value: e.id, label: e.name })));
const selected = computed(() => events.value.find((e) => e.id === eventId.value));
const canSubmit = computed(() => eventId.value !== '' && year.value !== null && Number.isInteger(year.value));

/** The year after the event's newest edition; the current year for an event without any */
function suggestedYear(event: EventWithEditions | undefined): number {
  const newest = event?.editions.reduce((max, e) => Math.max(max, e.year), 0);
  return newest ? newest + 1 : new Date().getFullYear();
}

watch(open, async (isOpen) => {
  if (!isOpen) return;
  error.value = null;
  existingId.value = null;
  eventDate.value = null;
  loadFailed.value = null;
  try {
    events.value = (await eventsApi.listEvents()).events;
  } catch (e) {
    loadFailed.value = notify.message(e);
    return;
  }
  eventId.value = events.value.length === 1 ? events.value[0]!.id : '';
  year.value = suggestedYear(selected.value);
});

watch(eventId, () => {
  year.value = suggestedYear(selected.value);
  existingId.value = null;
  error.value = null;
});

async function submit() {
  if (!canSubmit.value || saving.value) return;
  saving.value = true;
  error.value = null;
  existingId.value = null;
  try {
    const created = await editions.createEdition({ eventId: eventId.value, year: year.value!, ...(eventDate.value && { eventDate: eventDate.value }) });
    open.value = false;
    emit('created', created.editionId);
  } catch (e) {
    error.value = notify.message(e);
    if (e instanceof ApiError && e.code === 'editionExists') existingId.value = ((e.details as { editionId?: string } | undefined)?.editionId) ?? null;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <UiDialog v-model:open="open" :title="t('dashboard.new.title')" :description="t('dashboard.new.description')">
    <UiAlert v-if="loadFailed" variant="error">{{ loadFailed }}</UiAlert>
    <UiAlert v-else-if="events.length === 0" variant="info">
      {{ t('dashboard.new.noEvents') }}
      <template #actions><UiButton size="sm" variant="secondary" :to="{ name: 'events' }" @click="open = false">{{ t('dashboard.new.toEvents') }}</UiButton></template>
    </UiAlert>
    <form v-else id="new-edition-form" class="stack" @submit.prevent="submit">
      <UiField :label="t('dashboard.new.event')" required>
        <UiSelect v-model="eventId" :options="options" :placeholder="t('dashboard.new.eventPlaceholder')" data-autofocus />
      </UiField>
      <div class="grid-2">
        <UiField :label="t('dashboard.new.year')" required>
          <UiInput v-model="year" type="number" min="2000" max="2100" inputmode="numeric" />
        </UiField>
        <UiField :label="t('dashboard.new.eventDate')" :hint="t('dashboard.new.eventDateHint')">
          <UiDateInput v-model="eventDate" />
        </UiField>
      </div>
      <UiAlert v-if="error" variant="error">
        {{ error }}
        <template v-if="existingId" #actions>
          <RouterLink :to="{ name: 'edition', params: { id: existingId } }" @click="open = false">{{ t('dashboard.new.openExisting') }}</RouterLink>
        </template>
      </UiAlert>
    </form>
    <template #footer>
      <UiButton variant="secondary" @click="open = false">{{ t('common.cancel') }}</UiButton>
      <UiButton type="submit" form="new-edition-form" :loading="saving" :disabled="!canSubmit || events.length === 0">{{ t('dashboard.new.create') }}</UiButton>
    </template>
  </UiDialog>
</template>
