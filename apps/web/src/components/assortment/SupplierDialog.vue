<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useNotify } from '../../composables/useNotify.js';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Supplier, SupplierInput } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiTextarea from '../ui/UiTextarea.vue';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';

/** Create (`supplier` null) or edit a supplier with its contact details. */
const props = defineProps<{ supplier: Supplier | null }>();
const open = defineModel<boolean>('open', { default: false });
const { t } = useI18n();
const store = useAssortmentStore();
const notify = useNotify();
const server = useServerError({ nameTaken: 'name' }, () => ({ name: t('assortment.suppliers.name'), email: t('assortment.suppliers.email') }));

const blank = () => ({ name: '', contactPerson: '', phone: '', email: '', address: '' });
const form = reactive(blank());
const snapshot = ref('');
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    Object.assign(form, blank(), props.supplier && { name: props.supplier.name, contactPerson: props.supplier.contactPerson ?? '', phone: props.supplier.phone ?? '', email: props.supplier.email ?? '', address: props.supplier.address ?? '' });
    snapshot.value = JSON.stringify(form);
    submitted.value = false;
    server.clear();
  },
  { immediate: true },
);

const nameError = computed(() => server.field('name') ?? (submitted.value && !form.name.trim() ? t('assortment.nameRequired') : undefined));
// The server validates with zod's email(); this only catches obvious typos before the round trip
const emailError = computed(() => (submitted.value && form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim()) ? t('assortment.suppliers.emailInvalid') : undefined));

async function submit() {
  submitted.value = true;
  if (nameError.value || emailError.value) return;
  busy.value = true;
  server.clear();
  const optional = (value: string) => value.trim() || null;
  const input: SupplierInput = {
    name: form.name.trim(),
    contactPerson: optional(form.contactPerson),
    phone: optional(form.phone),
    email: optional(form.email),
    address: optional(form.address),
  };
  try {
    await store.run(() => (props.supplier ? assortmentApi.updateSupplier(props.supplier.id, input) : assortmentApi.createSupplier(input)));
    notify.success(t(props.supplier ? 'assortment.suppliers.updated' : 'assortment.suppliers.created', { name: input.name }));
    open.value = false;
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
    :title="supplier ? t('assortment.suppliers.editTitle') : t('assortment.suppliers.createTitle')"
    :dirty="dirty"
    :busy="busy"
    :error="server.general()"
    :submit-label="supplier ? t('common.save') : t('common.create')"
    @submit="submit"
  >
    <UiField :label="t('assortment.suppliers.name')" :error="nameError" required>
      <UiInput v-model="form.name" maxlength="200" data-autofocus autocomplete="off" />
    </UiField>
    <div class="grid-2">
      <UiField :label="t('assortment.suppliers.contactPerson')">
        <UiInput v-model="form.contactPerson" maxlength="200" autocomplete="off" />
      </UiField>
      <UiField :label="t('assortment.suppliers.phone')">
        <UiInput v-model="form.phone" type="tel" maxlength="100" autocomplete="off" />
      </UiField>
    </div>
    <UiField :label="t('assortment.suppliers.email')" :error="emailError">
      <UiInput v-model="form.email" type="email" maxlength="200" autocomplete="off" />
    </UiField>
    <UiField :label="t('assortment.suppliers.address')">
      <UiTextarea v-model="form.address" :rows="3" maxlength="500" />
    </UiField>
  </UiFormDialog>
</template>
