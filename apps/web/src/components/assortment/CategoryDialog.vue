<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useNotify } from '../../composables/useNotify.js';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Category } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';

/** Create (`category` null) or edit a category: name and the safety buffer added to its forecast. */
const props = defineProps<{ category: Category | null }>();
const open = defineModel<boolean>('open', { default: false });
const { t } = useI18n();
const store = useAssortmentStore();
const notify = useNotify();
const server = useServerError({ nameTaken: 'name' }, () => ({ name: t('assortment.categories.name'), bufferPercent: t('assortment.categories.bufferPercent') }));

const DEFAULT_BUFFER = 25;
const form = reactive<{ name: string; bufferPercent: number | null }>({ name: '', bufferPercent: DEFAULT_BUFFER });
const snapshot = ref('');
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    form.name = props.category?.name ?? '';
    form.bufferPercent = props.category?.bufferPercent ?? DEFAULT_BUFFER;
    snapshot.value = JSON.stringify(form);
    submitted.value = false;
    server.clear();
  },
  { immediate: true },
);

const nameError = computed(() => server.field('name') ?? (submitted.value && !form.name.trim() ? t('assortment.nameRequired') : undefined));
const bufferError = computed(() =>
  submitted.value && (form.bufferPercent === null || !Number.isInteger(form.bufferPercent) || form.bufferPercent < 0 || form.bufferPercent > 500) ? t('assortment.categories.bufferInvalid') : undefined,
);
async function submit() {
  submitted.value = true;
  if (nameError.value || bufferError.value) return;
  busy.value = true;
  server.clear();
  const input = { name: form.name.trim(), bufferPercent: form.bufferPercent! };
  try {
    await store.run(() => (props.category ? assortmentApi.updateCategory(props.category.id, input) : assortmentApi.createCategory(input)));
    notify.success(t(props.category ? 'assortment.categories.updated' : 'assortment.categories.created', { name: input.name }));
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
    :title="category ? t('assortment.categories.editTitle') : t('assortment.categories.createTitle')"
    :dirty="dirty"
    :busy="busy"
    :error="server.general()"
    :submit-label="category ? t('common.save') : t('common.create')"
    @submit="submit"
  >
    <UiField :label="t('assortment.categories.name')" :error="nameError" required>
      <UiInput v-model="form.name" maxlength="100" data-autofocus autocomplete="off" />
    </UiField>
    <UiField :label="t('assortment.categories.bufferPercent')" :hint="t('assortment.categories.bufferHint')" :error="bufferError" required>
      <UiInput v-model="form.bufferPercent" type="number" min="0" max="500" step="1" />
    </UiField>
  </UiFormDialog>
</template>
