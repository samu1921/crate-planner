<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useNotify } from '../../composables/useNotify.js';
import * as assortmentApi from '../../lib/api/assortment.js';
import type { Variety } from '../../lib/api/types.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiFormDialog from '../ui/UiFormDialog.vue';
import { useServerError } from '../../composables/useServerError.js';

/**
 * Create (`variety` null) or edit a variety. `categoryId` preselects the category when it is added from a group.
 * Varieties carry no sizes or brands: those are articles.
 */
const props = defineProps<{ variety: Variety | null; categoryId?: string }>();
const open = defineModel<boolean>('open', { default: false });
const { t, n } = useI18n();
const store = useAssortmentStore();
const notify = useNotify();
const server = useServerError({ nameTaken: 'name', substituteCycle: 'substitute' }, () => ({
  name: t('assortment.varieties.name'),
  substituteFactor: t('assortment.varieties.factor'),
}));

const form = reactive({ name: '', categoryId: '', substituteVarietyId: '', substituteFactor: 1 as number | null, active: true });
const snapshot = ref('');
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    form.name = props.variety?.name ?? '';
    form.categoryId = props.variety?.categoryId ?? props.categoryId ?? '';
    form.substituteVarietyId = props.variety?.substituteVarietyId ?? '';
    form.substituteFactor = props.variety?.substituteFactor ?? 1;
    form.active = props.variety?.active ?? true;
    snapshot.value = JSON.stringify(form);
    submitted.value = false;
    server.clear();
  },
  { immediate: true },
);

const categoryOptions = computed(() => store.categories.map((c) => ({ value: c.id, label: c.name })));
/** Every other variety, labelled with its category so equal names stay apart */
const substituteOptions = computed(() =>
  store.varieties
    .filter((v) => v.id !== props.variety?.id)
    .map((v) => ({ value: v.id, label: `${v.name} (${v.category})` }))
    .sort((a, b) => a.label.localeCompare(b.label)),
);
const substituteName = computed(() => store.varietyById.get(form.substituteVarietyId)?.name);

const nameError = computed(() => server.field('name') ?? (submitted.value && !form.name.trim() ? t('assortment.nameRequired') : undefined));
const categoryError = computed(() => (submitted.value && !form.categoryId ? t('assortment.varieties.categoryRequired') : undefined));
const factorError = computed(() =>
  submitted.value && form.substituteVarietyId && (form.substituteFactor === null || form.substituteFactor < 0 || form.substituteFactor > 5) ? t('assortment.varieties.factorInvalid') : undefined,
);

async function submit() {
  submitted.value = true;
  if (nameError.value || categoryError.value || factorError.value) return;
  busy.value = true;
  server.clear();
  const input = {
    name: form.name.trim(),
    categoryId: form.categoryId,
    substituteVarietyId: form.substituteVarietyId || null,
    substituteFactor: form.substituteVarietyId ? form.substituteFactor! : 1,
    active: form.active,
  };
  try {
    await store.run(() => (props.variety ? assortmentApi.updateVariety(props.variety.id, input) : assortmentApi.createVariety(input)));
    notify.success(t(props.variety ? 'assortment.varieties.updated' : 'assortment.varieties.created', { name: input.name }));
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
    :title="variety ? t('assortment.varieties.editTitle') : t('assortment.varieties.createTitle')"
    :dirty="dirty"
    :busy="busy"
    :error="server.general()"
    :submit-label="variety ? t('common.save') : t('common.create')"
    @submit="submit"
  >
    <UiField :label="t('assortment.varieties.name')" :hint="t('assortment.varieties.nameHint')" :error="nameError" required>
      <UiInput v-model="form.name" maxlength="100" data-autofocus autocomplete="off" />
    </UiField>
    <UiField :label="t('assortment.varieties.category')" :error="categoryError" required>
      <UiSelect v-model="form.categoryId" :options="categoryOptions" :placeholder="t('assortment.varieties.categoryPlaceholder')" />
    </UiField>
    <UiField :label="t('assortment.varieties.substitute')" :hint="t('assortment.varieties.substituteHint')" :error="server.field('substitute')">
      <UiSelect v-model="form.substituteVarietyId" :options="substituteOptions" :placeholder="t('assortment.varieties.noSubstitute')" />
    </UiField>
    <UiField
      v-if="form.substituteVarietyId"
      :label="t('assortment.varieties.factor')"
      :hint="t('assortment.varieties.factorHint', { name: substituteName ?? '', example: n(0.5, { maximumFractionDigits: 1 }) })"
      :error="factorError"
    >
      <UiInput v-model="form.substituteFactor" type="number" min="0" max="5" step="0.1" />
    </UiField>
    <UiCheckbox v-model="form.active" :label="t('assortment.varieties.active')" :hint="t('assortment.varieties.activeHint')" />
  </UiFormDialog>
</template>
