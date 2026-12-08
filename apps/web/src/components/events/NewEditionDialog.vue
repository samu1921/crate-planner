<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import * as editionsApi from '../../lib/api/editions.js';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';
import UiDateInput from '../ui/UiDateInput.vue';
import UiField from '../ui/UiField.vue';
import UiNumberStepper from '../ui/UiNumberStepper.vue';

/**
 * Creates an edition (one year of the event) with year and date, then opens its page. The server fills the rest from
 * the event's defaults and the previous edition.
 */
const props = defineProps<{ eventId: string; eventName: string; suggestedYear: number }>();
const open = defineModel<boolean>('open', { default: false });
const { t } = useI18n();
const router = useRouter();
const server = useServerError({ editionExists: 'year' });

const year = ref(props.suggestedYear);
const eventDate = ref<string | null>(null);
const busy = ref(false);
const dirty = computed(() => eventDate.value !== null || year.value !== props.suggestedYear);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    year.value = props.suggestedYear;
    eventDate.value = null;
    server.clear();
  },
  { immediate: true },
);
// A date fixes the year: picking it saves a second input
watch(eventDate, (date) => {
  if (date) year.value = Number(date.slice(0, 4));
});

async function submit() {
  busy.value = true;
  server.clear();
  try {
    const edition = await editionsApi.createEdition({ eventId: props.eventId, year: year.value, ...(eventDate.value && { eventDate: eventDate.value }) });
    open.value = false;
    await router.push({ name: 'edition', params: { id: edition.editionId } });
  } catch (e) {
    server.error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiFormDialog
    v-model:open="open"
    size="sm"
    :title="t('events.newEdition.title', { name: eventName })"
    :description="t('events.newEdition.description')"
    :dirty="dirty"
    :busy="busy"
    :error="server.general()"
    :submit-label="t('events.newEdition.submit')"
    @submit="submit"
  >
    <UiField :label="t('events.newEdition.year')" :error="server.field('year')" required>
      <UiNumberStepper v-model="year" :min="2000" :max="2100" />
    </UiField>
    <UiField :label="t('events.newEdition.date')" :hint="t('events.newEdition.dateHint')">
      <UiDateInput v-model="eventDate" />
    </UiField>
  </UiFormDialog>
</template>
