<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useNotify } from '../../composables/useNotify.js';
import * as eventsApi from '../../lib/api/events.js';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';
import { emptyEventForm, toEventInput } from './eventForm.js';
import EventFields from './EventFields.vue';

/** Creates an event and opens its page. */
defineProps<{ events: readonly { id: string; name: string }[] }>();
const open = defineModel<boolean>('open', { default: false });
const { t } = useI18n();
const router = useRouter();
const notify = useNotify();
const server = useServerError({ nameTaken: 'name', referenceCycle: 'reference' }, () => ({ name: t('events.fields.name') }));

const form = ref(emptyEventForm());
const snapshot = ref('');
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => JSON.stringify(form.value) !== snapshot.value);
const nameError = computed(() => server.field('name') ?? (submitted.value && !form.value.name.trim() ? t('events.nameRequired') : undefined));

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    form.value = emptyEventForm();
    snapshot.value = JSON.stringify(form.value);
    submitted.value = false;
    server.clear();
  },
  { immediate: true },
);

async function submit() {
  submitted.value = true;
  if (nameError.value) return;
  busy.value = true;
  server.clear();
  try {
    const { event } = await eventsApi.createEvent(toEventInput(form.value));
    notify.success(t('events.created', { name: event.name }));
    open.value = false;
    await router.push({ name: 'event', params: { id: event.id } });
  } catch (e) {
    server.error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiFormDialog v-model:open="open" :title="t('events.createTitle')" :description="t('events.createDescription')" :dirty="dirty" :busy="busy" :error="server.general()" :submit-label="t('common.create')" @submit="submit">
    <EventFields v-model="form" :events="events" :errors="{ name: nameError, reference: server.field('reference') }" />
  </UiFormDialog>
</template>
