<script setup lang="ts">
import { Download, Receipt, Trash2, Truck, ShoppingCart } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useConfirm } from '../../composables/useConfirm.js';
import { useNotify } from '../../composables/useNotify.js';
import { editions, type EditionDetail, type Locale } from '../../lib/api/index.js';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The buttons of the edition header: order PDF in a chosen language, the next status step (with confirmation) and,
 * for admins, deleting a draft. Settling is not a button here: it happens when the invoice is applied.
 */
const props = defineProps<{ edition: EditionDetail; canEdit: boolean; isAdmin: boolean; dirty: boolean }>();
const emit = defineEmits<{ changed: []; deleted: [] }>();
const { t, locale } = useI18n();
const notify = useNotify();
const { confirm } = useConfirm();

const pdfLocale = ref<Locale>(locale.value === 'en' ? 'en' : 'de');
const downloading = ref(false);
const changing = ref(false);
const deleting = ref(false);

const localeOptions = computed(() => (['de', 'en'] as const).map((value) => ({ value, label: t(`enums.locale.${value}`) })));
const NEXT_STATUS = { draft: 'ordered', ordered: 'delivered' } as const;
const next = computed(() => NEXT_STATUS[props.edition.status as keyof typeof NEXT_STATUS] ?? null);

async function downloadPdf() {
  downloading.value = true;
  try {
    await editions.downloadEditionPdf(props.edition.editionId, pdfLocale.value);
  } catch (e) {
    notify.error(e);
  } finally {
    downloading.value = false;
  }
}

async function advance() {
  const status = next.value;
  if (!status) return;
  const message = [t(`edition.status.${status}.message`), props.dirty ? t('edition.status.unsavedNote') : ''].filter(Boolean).join(' ');
  if (!(await confirm({ title: t(`edition.status.${status}.title`), message, confirmLabel: t(`edition.status.${status}.confirm`) }))) return;
  changing.value = true;
  try {
    await editions.updateEdition(props.edition.editionId, { expectedVersion: props.edition.version, status });
    notify.success('edition.status.changed', { status: { key: `enums.editionStatus.${status}` } });
    emit('changed');
  } catch (e) {
    notify.error(e);
    emit('changed');
  } finally {
    changing.value = false;
  }
}

async function remove() {
  if (!(await confirm({ title: t('edition.delete.title'), message: t('edition.delete.message', { name: `${props.edition.event} ${props.edition.year}` }), confirmLabel: t('common.delete'), danger: true }))) return;
  deleting.value = true;
  try {
    await editions.deleteEdition(props.edition.editionId);
    emit('deleted');
  } catch (e) {
    notify.error(e);
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div class="actions">
    <div class="pdf">
      <UiSelect v-model="pdfLocale" :options="localeOptions" :aria-label="t('edition.pdf.language')" class="locale" />
      <UiButton variant="secondary" :loading="downloading" @click="downloadPdf"><template #icon><Download aria-hidden="true" /></template>{{ t('edition.pdf.download') }}</UiButton>
    </div>
    <template v-if="canEdit">
      <UiButton v-if="next" :loading="changing" @click="advance">
        <template #icon><ShoppingCart v-if="next === 'ordered'" aria-hidden="true" /><Truck v-else aria-hidden="true" /></template>
        {{ t(`edition.status.${next}.button`) }}
      </UiButton>
      <UiButton v-else-if="edition.status === 'delivered' || edition.status === 'ordered'" :to="{ name: 'invoice', params: { id: edition.editionId } }">
        <template #icon><Receipt aria-hidden="true" /></template>{{ t('edition.invoice.settle') }}
      </UiButton>
    </template>
    <UiButton v-if="isAdmin && edition.status === 'draft'" variant="danger" :loading="deleting" @click="remove"><template #icon><Trash2 aria-hidden="true" /></template>{{ t('common.delete') }}</UiButton>
  </div>
</template>

<style scoped>
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.pdf {
  display: flex;
  gap: var(--space-2);
}

.locale {
  width: auto;
}
</style>
