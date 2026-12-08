<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiTextarea from '../ui/UiTextarea.vue';
import type { EventForm } from './eventForm.js';

/** The fields of an event, for the create dialog and the event page. Field errors come in already translated. */
const props = defineProps<{ events: readonly { id: string; name: string }[]; selfId?: string; errors?: { name?: string; reference?: string } }>();
const form = defineModel<EventForm>({ required: true });
const { t } = useI18n();
const store = useAssortmentStore();

const supplierOptions = computed(() => store.suppliers.map((s) => ({ value: s.id, label: s.name })));
const referenceOptions = computed(() => props.events.filter((e) => e.id !== props.selfId).map((e) => ({ value: e.id, label: e.name })));
const handoverOptions = computed(() => (['delivery', 'pickup'] as const).map((value) => ({ value, label: t(`enums.handover.${value}`) })));
</script>

<template>
  <div class="stack">
    <UiField :label="t('events.fields.name')" :error="errors?.name" required>
      <UiInput v-model="form.name" maxlength="200" autocomplete="off" data-autofocus />
    </UiField>
    <UiField :label="t('events.fields.referenceEvent')" :hint="t('events.fields.referenceEventHint')" :error="errors?.reference">
      <UiSelect v-model="form.referenceEventId" :options="referenceOptions" :placeholder="t('events.fields.noReference')" />
    </UiField>
    <div class="grid-2">
      <UiField :label="t('events.fields.defaultSupplier')">
        <UiSelect v-model="form.defaultSupplierId" :options="supplierOptions" :placeholder="t('events.fields.noSupplier')" />
      </UiField>
      <UiField :label="t('events.fields.defaultHandover')" :hint="t('events.fields.defaultHandoverHint')">
        <UiSelect v-model="form.defaultHandover" :options="handoverOptions" />
      </UiField>
    </div>
    <UiField :label="t('events.fields.defaultLocation')">
      <UiInput v-model="form.defaultLocation" maxlength="500" autocomplete="off" />
    </UiField>
    <UiField :label="t('events.fields.defaultInvoiceRecipient')" :hint="t('events.fields.defaultInvoiceRecipientHint')">
      <UiTextarea v-model="form.defaultInvoiceRecipient" :rows="3" maxlength="500" />
    </UiField>
    <div class="grid-2">
      <UiField :label="t('events.fields.defaultContactName')">
        <UiInput v-model="form.defaultContactName" maxlength="200" autocomplete="off" />
      </UiField>
      <UiField :label="t('events.fields.defaultContactPhone')">
        <UiInput v-model="form.defaultContactPhone" type="tel" maxlength="100" autocomplete="off" />
      </UiField>
    </div>
    <UiCheckbox v-model="form.active" :label="t('events.fields.active')" :hint="t('events.fields.activeHint')" />
  </div>
</template>
