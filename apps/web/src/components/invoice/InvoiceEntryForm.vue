<script setup lang="ts">
import { ClipboardPaste, Plus, Trash2 } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import { invoices, type Invoice } from '../../lib/api/index.js';
import UiAlert from '../ui/UiAlert.vue';
import UiButton from '../ui/UiButton.vue';
import UiDateInput from '../ui/UiDateInput.vue';
import UiField from '../ui/UiField.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiSection from '../ui/UiSection.vue';
import UiTextarea from '../ui/UiTextarea.vue';
import { emptyLine, parsePastedLines, type DraftLine } from './parseInvoicePaste.js';

/**
 * Entry of an invoice as printed: header, one row per printed line, and a paste box for lines copied from a table.
 * Recording only stores and matches the lines; nothing is applied to the edition from here.
 */
const props = defineProps<{ editionId: string; replacing?: boolean }>();
const emit = defineEmits<{ recorded: [invoice: Invoice]; cancel: []; dirty: [dirty: boolean] }>();
const { t } = useI18n();
const format = useFormat();
const notify = useNotify();

const invoiceNo = ref('');
const invoiceDate = ref<string | null>(null);
const total = ref<number | null>(null);
const lines = reactive<(DraftLine & { id: number })[]>([]);
let nextId = 0;
const addLine = (line: DraftLine = emptyLine()) => lines.push({ ...line, id: nextId++ });
addLine();

const pasteText = ref('');
const pasteInfo = ref<string | null>(null);
const saving = ref(false);
const error = ref<string | null>(null);

const isBlank = (line: DraftLine) => !line.description && line.quantity === null && line.unitPrice === null && line.lineTotal === null && !line.supplierArticleNo && !line.packageHint;
const filled = computed(() => lines.filter((l) => !isBlank(l)));
const dirty = computed(() => filled.value.length > 0 || invoiceNo.value !== '' || invoiceDate.value !== null || total.value !== null);
watch(dirty, (value) => emit('dirty', value), { immediate: true });

const linesTotal = computed(() => Math.round(filled.value.reduce((sum, l) => sum + (l.lineTotal ?? 0), 0) * 100) / 100);
const lineValid = (l: DraftLine) => l.description.trim() !== '' && l.quantity !== null && l.quantity > 0 && l.unitPrice !== null && l.lineTotal !== null;
const canSubmit = computed(() => filled.value.length > 0 && filled.value.every(lineValid) && total.value !== null);

function addPasted() {
  const { lines: parsed, skipped } = parsePastedLines(pasteText.value);
  if (parsed.length > 0) {
    // The empty starter row makes room for the pasted lines
    if (lines.length === 1 && isBlank(lines[0]!)) lines.splice(0, 1);
    parsed.forEach((line) => addLine(line));
    if (total.value === null) total.value = Math.round(parsed.reduce((sum, l) => sum + (l.lineTotal ?? 0), 0) * 100) / 100;
    pasteText.value = '';
  }
  pasteInfo.value = [t('invoice.entry.pasteResult', { count: format.integer(parsed.length) }, parsed.length), skipped > 0 ? t('invoice.entry.pasteSkipped', { count: format.integer(skipped) }, skipped) : ''].filter(Boolean).join(' ');
}

const removeLine = (index: number) => {
  lines.splice(index, 1);
  if (lines.length === 0) addLine();
};

async function submit() {
  if (!canSubmit.value || saving.value) return;
  saving.value = true;
  error.value = null;
  try {
    const invoice = await invoices.recordInvoice(props.editionId, {
      invoiceNo: invoiceNo.value.trim() || null,
      invoiceDate: invoiceDate.value,
      total: total.value!,
      lines: filled.value.map((l) => ({
        supplierArticleNo: l.supplierArticleNo.trim() || null,
        description: l.description.trim(),
        quantity: l.quantity!,
        packageHint: l.packageHint.trim() || null,
        unitPrice: l.unitPrice!,
        lineTotal: l.lineTotal!,
      })),
    });
    emit('dirty', false);
    notify.success(t('invoice.entry.recorded'));
    emit('recorded', invoice);
  } catch (e) {
    error.value = notify.message(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <UiSection :title="props.replacing ? t('invoice.entry.titleReplace') : t('invoice.entry.title')" :description="t('invoice.entry.intro')">
    <UiAlert v-if="replacing" variant="warning">{{ t('invoice.entry.replaceWarning') }}</UiAlert>

    <form class="stack" @submit.prevent="submit">
      <div class="grid-3">
        <UiField :label="t('invoice.entry.invoiceNo')"><UiInput v-model="invoiceNo" maxlength="50" /></UiField>
        <UiField :label="t('invoice.entry.invoiceDate')"><UiDateInput v-model="invoiceDate" /></UiField>
        <UiField :label="t('invoice.entry.total')" :hint="filled.length > 0 ? t('invoice.entry.linesSum', { sum: format.euros(linesTotal) }) : undefined" required>
          <UiInput v-model="total" type="number" step="0.01" inputmode="decimal" />
        </UiField>
      </div>

      <details class="paste">
        <summary><ClipboardPaste aria-hidden="true" /> {{ t('invoice.entry.pasteTitle') }}</summary>
        <div class="stack-sm">
          <p class="muted small">{{ t('invoice.entry.pasteHint') }}</p>
          <UiField :label="t('invoice.entry.pasteLabel')">
            <UiTextarea v-model="pasteText" :rows="5" class="mono" spellcheck="false" />
          </UiField>
          <div class="cluster">
            <UiButton variant="secondary" :disabled="pasteText.trim() === ''" @click="addPasted">{{ t('invoice.entry.pasteAdd') }}</UiButton>
            <span v-if="pasteInfo" class="small" role="status">{{ pasteInfo }}</span>
          </div>
        </div>
      </details>

      <ol class="rows">
        <li v-for="(line, index) in lines" :key="line.id" class="row">
          <span class="number" aria-hidden="true">{{ index + 1 }}</span>
          <UiField :label="t('invoice.entry.articleNo')"><UiInput v-model="line.supplierArticleNo" maxlength="50" /></UiField>
          <UiField :label="t('invoice.entry.description')"><UiInput v-model="line.description" maxlength="300" /></UiField>
          <UiField :label="t('invoice.entry.quantity')"><UiInput v-model="line.quantity" type="number" min="0" step="1" inputmode="numeric" /></UiField>
          <UiField :label="t('invoice.entry.packageHint')"><UiInput v-model="line.packageHint" maxlength="100" :placeholder="t('invoice.entry.packageHintExample')" /></UiField>
          <UiField :label="t('invoice.entry.unitPrice')"><UiInput v-model="line.unitPrice" type="number" step="0.01" inputmode="decimal" /></UiField>
          <UiField :label="t('invoice.entry.lineTotal')"><UiInput v-model="line.lineTotal" type="number" step="0.01" inputmode="decimal" /></UiField>
          <div class="remove"><UiIconButton :label="t('invoice.entry.removeLine', { line: index + 1 })" variant="danger" @click="removeLine(index)"><Trash2 aria-hidden="true" /></UiIconButton></div>
        </li>
      </ol>
      <div><UiButton variant="secondary" size="sm" @click="addLine()"><template #icon><Plus aria-hidden="true" /></template>{{ t('invoice.entry.addLine') }}</UiButton></div>

      <UiAlert v-if="error" variant="error">{{ error }}</UiAlert>
      <div class="cluster end">
        <UiButton v-if="replacing" variant="ghost" @click="emit('cancel')">{{ t('common.cancel') }}</UiButton>
        <UiButton type="submit" :loading="saving" :disabled="!canSubmit">{{ t('invoice.entry.submit') }}</UiButton>
      </div>
    </form>
  </UiSection>
</template>

<style scoped>
.paste > summary {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-weight: 600;
  cursor: pointer;
  margin-bottom: var(--space-2);
}

.mono {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

.rows {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
  padding: var(--space-3);
  padding-inline-start: 2.2rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.number {
  position: absolute;
  inset-block-start: var(--space-3);
  inset-inline-start: var(--space-3);
  font-size: var(--text-sm);
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.row > :nth-child(3) {
  grid-column: 1 / -1;
}

.remove {
  display: flex;
  justify-content: flex-end;
  grid-column: 1 / -1;
}

/* Wide screens: one line per invoice line, field labels only above the first row (the inputs keep their labels for screen readers) */
@media (min-width: 64rem) {
  .row {
    grid-template-columns: 6rem minmax(12rem, 1fr) 5.5rem 9rem 6.5rem 6.5rem auto;
    align-items: end;
    padding: 0;
    padding-inline-start: 2rem;
    border: 0;
  }

  .number {
    inset-block-start: auto;
    inset-block-end: 0.55rem;
    inset-inline-start: 0.3rem;
  }

  .row > :nth-child(3) {
    grid-column: auto;
  }

  .remove {
    grid-column: auto;
  }

  .row:not(:first-child) :deep(.label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}
</style>
