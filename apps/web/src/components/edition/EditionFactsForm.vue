<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import { editions, type EditionDetail, type EditionFacts, type Handover } from '../../lib/api/index.js';
import { ApiError } from '../../lib/http.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import { useClubStore } from '../../stores/club.js';
import UiAlert from '../ui/UiAlert.vue';
import UiButton from '../ui/UiButton.vue';
import UiDateInput from '../ui/UiDateInput.vue';
import UiDateTimeInput from '../ui/UiDateTimeInput.vue';
import UiField from '../ui/UiField.vue';
import UiInput from '../ui/UiInput.vue';
import UiSection from '../ui/UiSection.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiTextarea from '../ui/UiTextarea.vue';

/**
 * The key facts of an edition. Editors get a form that sends only what changed together with the version they saw;
 * a concurrent change (Claude, another browser) is reported without losing the typed input. Viewers get the values.
 */
const props = defineProps<{ edition: EditionDetail; canEdit: boolean }>();
const emit = defineEmits<{ saved: []; reload: []; dirty: [dirty: boolean] }>();
const { t } = useI18n();
const format = useFormat();
const notify = useNotify();
const assortment = useAssortmentStore();
const club = useClubStore();

interface Draft {
  eventDate: string | null;
  handover: Handover;
  handoverAt: string | null;
  returnAt: string | null;
  location: string;
  invoiceRecipient: string;
  contactName: string;
  contactPhone: string;
  ordererName: string;
  ordererPhone: string;
  ordererEmail: string;
  headcount: number | null;
  supplierId: string;
  notes: string;
}

const TEXT_FIELDS = ['location', 'invoiceRecipient', 'contactName', 'contactPhone', 'ordererName', 'ordererPhone', 'ordererEmail', 'notes'] as const;

const toDraft = (e: EditionDetail): Draft => ({
  eventDate: e.eventDate,
  handover: e.handover,
  handoverAt: e.handoverAt,
  returnAt: e.returnAt,
  location: e.location ?? '',
  invoiceRecipient: e.invoiceRecipient ?? '',
  contactName: e.contactName ?? '',
  contactPhone: e.contactPhone ?? '',
  ordererName: e.ordererName ?? '',
  ordererPhone: e.ordererPhone ?? '',
  ordererEmail: e.ordererEmail ?? '',
  headcount: e.headcount,
  supplierId: e.supplier.id,
  notes: e.notes ?? '',
});

const baseline = computed(() => toDraft(props.edition));
const draft = reactive<Draft>(toDraft(props.edition));
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

/** What differs from the saved state, in the shape the API takes (`null` clears a field) */
const patch = computed<EditionFacts>(() => {
  const base = baseline.value;
  const out: Record<string, unknown> = {};
  for (const key of TEXT_FIELDS) {
    const value = draft[key].trim();
    if (value !== base[key]) out[key] = value === '' ? null : value;
  }
  for (const key of ['eventDate', 'handoverAt', 'returnAt', 'headcount', 'handover', 'supplierId'] as const) {
    if (draft[key] !== base[key]) out[key] = draft[key];
  }
  return out as EditionFacts;
});
const dirty = computed(() => Object.keys(patch.value).length > 0);
watch(dirty, (value) => emit('dirty', value), { immediate: true });

const conflict = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);

// Follow the server while the user has not typed anything; after a version conflict the user chose to reload
watch(baseline, (next, previous) => {
  if (conflict.value || same(draft, previous)) {
    Object.assign(draft, next);
    conflict.value = false;
  }
});

onMounted(() => {
  void assortment.ensure().catch(() => undefined);
  void club.ensure().catch(() => undefined);
});

const handoverOptions = computed(() => (['delivery', 'pickup'] as const).map((value) => ({ value, label: t(`enums.handover.${value}`) })));
const supplierOptions = computed(() => {
  const list = assortment.suppliers.map((s) => ({ value: s.id, label: s.name }));
  return list.some((s) => s.value === props.edition.supplier.id) ? list : [{ value: props.edition.supplier.id, label: props.edition.supplier.name }, ...list];
});
const handoverAtLabel = computed(() => t(`edition.facts.handoverAt.${draft.handover}`));
const clubDefault = (key: 'ordererName' | 'ordererPhone' | 'ordererEmail') => club.club?.[key] ?? '';

const fieldLabels = computed<Record<string, string>>(() => ({
  ordererEmail: t('edition.facts.ordererEmail'),
  headcount: t('edition.facts.headcount'),
  handoverAt: handoverAtLabel.value,
  returnAt: t('edition.facts.returnAt'),
  eventDate: t('edition.facts.eventDate'),
  supplier: t('edition.facts.supplier'),
}));

async function save() {
  if (!dirty.value || saving.value) return;
  saving.value = true;
  error.value = null;
  try {
    const updated = await editions.updateEdition(props.edition.editionId, { expectedVersion: props.edition.version, ...patch.value });
    conflict.value = false;
    Object.assign(draft, toDraft({ ...props.edition, ...updated }));
    notify.success(t('edition.facts.saved'));
    emit('saved');
  } catch (e) {
    if (e instanceof ApiError && e.code === 'versionConflict') conflict.value = true;
    else error.value = notify.message(e, fieldLabels.value);
  } finally {
    saving.value = false;
  }
}

const discard = () => {
  Object.assign(draft, baseline.value);
  conflict.value = false;
  error.value = null;
};
</script>

<template>
  <UiSection :title="t('edition.facts.title')">
    <form v-if="canEdit" class="stack" @submit.prevent="save">
      <UiAlert v-if="conflict" variant="warning" :title="t('edition.facts.conflict.title')">
        {{ t('edition.facts.conflict.message') }}
        <template #actions><UiButton size="sm" variant="secondary" @click="emit('reload')">{{ t('edition.facts.conflict.reload') }}</UiButton></template>
      </UiAlert>

      <div class="grid-2">
        <UiField :label="t('edition.facts.eventDate')"><UiDateInput v-model="draft.eventDate" /></UiField>
        <UiField :label="t('edition.facts.supplier')" :hint="t('edition.facts.supplierHint')">
          <UiSelect v-model="draft.supplierId" :options="supplierOptions" />
        </UiField>
        <UiField :label="t('edition.facts.handover')"><UiSelect v-model="draft.handover" :options="handoverOptions" /></UiField>
        <UiField :label="handoverAtLabel"><UiDateTimeInput v-model="draft.handoverAt" /></UiField>
        <UiField :label="t('edition.facts.returnAt')"><UiDateTimeInput v-model="draft.returnAt" /></UiField>
        <UiField :label="t('edition.facts.location')"><UiInput v-model="draft.location" maxlength="500" /></UiField>
        <UiField :label="t('edition.facts.invoiceRecipient')"><UiInput v-model="draft.invoiceRecipient" maxlength="500" /></UiField>
        <UiField :label="t('edition.facts.headcount')"><UiInput v-model="draft.headcount" type="number" min="1" inputmode="numeric" /></UiField>
        <UiField :label="t('edition.facts.contactName')"><UiInput v-model="draft.contactName" maxlength="200" /></UiField>
        <UiField :label="t('edition.facts.contactPhone')"><UiInput v-model="draft.contactPhone" type="tel" maxlength="100" /></UiField>
      </div>

      <fieldset class="orderer">
        <legend>{{ t('edition.facts.orderer') }}</legend>
        <p class="muted small">{{ t('edition.facts.ordererHint') }}</p>
        <div class="grid-3">
          <UiField :label="t('edition.facts.ordererName')"><UiInput v-model="draft.ordererName" :placeholder="clubDefault('ordererName')" maxlength="200" /></UiField>
          <UiField :label="t('edition.facts.ordererPhone')"><UiInput v-model="draft.ordererPhone" type="tel" :placeholder="clubDefault('ordererPhone')" maxlength="100" /></UiField>
          <UiField :label="t('edition.facts.ordererEmail')"><UiInput v-model="draft.ordererEmail" type="email" :placeholder="clubDefault('ordererEmail')" /></UiField>
        </div>
      </fieldset>

      <UiField :label="t('edition.facts.notes')" :hint="t('edition.facts.notesHint')"><UiTextarea v-model="draft.notes" :rows="3" maxlength="2000" /></UiField>

      <UiAlert v-if="error" variant="error">{{ error }}</UiAlert>
      <div class="cluster end">
        <UiButton variant="ghost" :disabled="!dirty || saving" @click="discard">{{ t('edition.facts.discard') }}</UiButton>
        <UiButton type="submit" :loading="saving" :disabled="!dirty">{{ t('common.save') }}</UiButton>
      </div>
    </form>

    <dl v-else class="facts">
      <div v-if="edition.eventDate"><dt>{{ t('edition.facts.eventDate') }}</dt><dd>{{ format.date(edition.eventDate) }}</dd></div>
      <div><dt>{{ t('edition.facts.supplier') }}</dt><dd>{{ edition.supplier.name }}</dd></div>
      <div><dt>{{ t('edition.facts.handover') }}</dt><dd>{{ t(`enums.handover.${edition.handover}`) }}</dd></div>
      <div v-if="edition.handoverAt"><dt>{{ t(`edition.facts.handoverAt.${edition.handover}`) }}</dt><dd>{{ format.localDateTime(edition.handoverAt) }}</dd></div>
      <div v-if="edition.returnAt"><dt>{{ t('edition.facts.returnAt') }}</dt><dd>{{ format.localDateTime(edition.returnAt) }}</dd></div>
      <div v-if="edition.location"><dt>{{ t('edition.facts.location') }}</dt><dd>{{ edition.location }}</dd></div>
      <div v-if="edition.invoiceRecipient"><dt>{{ t('edition.facts.invoiceRecipient') }}</dt><dd>{{ edition.invoiceRecipient }}</dd></div>
      <div v-if="edition.headcount"><dt>{{ t('edition.facts.headcount') }}</dt><dd>{{ format.integer(edition.headcount) }}</dd></div>
      <div v-if="edition.contactName || edition.contactPhone"><dt>{{ t('edition.facts.contact') }}</dt><dd>{{ [edition.contactName, edition.contactPhone].filter(Boolean).join(', ') }}</dd></div>
      <div v-if="edition.ordererName || edition.ordererPhone || edition.ordererEmail">
        <dt>{{ t('edition.facts.orderer') }}</dt>
        <dd>{{ [edition.ordererName, edition.ordererPhone, edition.ordererEmail].filter(Boolean).join(', ') }}</dd>
      </div>
      <div v-if="edition.notes"><dt>{{ t('edition.facts.notes') }}</dt><dd class="notes">{{ edition.notes }}</dd></div>
    </dl>
  </UiSection>
</template>

<style scoped>
.orderer {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

legend {
  padding-inline: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--fg-secondary);
}

.orderer p {
  margin: 0;
}

.facts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
  gap: var(--space-3) var(--space-4);
  margin: 0;
}

dt {
  font-size: var(--text-sm);
  color: var(--muted);
}

dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.notes {
  white-space: pre-line;
}
</style>
