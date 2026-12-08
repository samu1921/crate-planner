<script setup lang="ts">
import { Sparkles } from '@lucide/vue';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useConfirm } from '../../composables/useConfirm.js';
import { useFormat } from '../../composables/useFormat.js';
import { useNotify } from '../../composables/useNotify.js';
import { events as eventsApi, forecasts, type EditionDetail, type EventWithEditions, type Forecast } from '../../lib/api/index.js';
import { ApiError } from '../../lib/http.js';
import { useAssortmentStore } from '../../stores/assortment.js';
import UiAlert from '../ui/UiAlert.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiSection from '../ui/UiSection.vue';
import ForecastOptionsForm from './ForecastOptionsForm.vue';
import ForecastResultView, { type ForecastAnswer } from './ForecastResultView.vue';
import { changeCount, emptyOptions, toRequest, type ForecastOptions } from './forecastOptions.js';

/**
 * Suggest, review, apply. A suggestion changes nothing until it is applied; applying needs the order to be unchanged
 * in its lines, headcount and supplier since the suggestion was made (the server refuses a stale one, and the panel
 * offers to run it again). Notes, dates and contacts do not matter.
 */
const props = defineProps<{ edition: EditionDetail; canEdit: boolean; linesDirty: boolean }>();
const emit = defineEmits<{ applied: [] }>();
const { t, locale } = useI18n();
const format = useFormat();
const notify = useNotify();
const { confirm } = useConfirm();
const assortment = useAssortmentStore();

const options = ref<ForecastOptions>(emptyOptions());
const events = ref<EventWithEditions[]>([]);
const running = ref(false);
const applying = ref(false);
const overwriteManual = ref(false);
const keepOthers = ref(false);
const error = ref<string | null>(null);
const staleOnApply = ref(false);
/** The result of a run in this session, with the edition version it was made for */
const run = ref<{ forecast: Forecast; version: number; applied: boolean } | null>(null);

onMounted(() => {
  void assortment.ensure().catch(() => undefined);
  if (props.canEdit && props.edition.status === 'draft') void eventsApi.listEvents().then((r) => (events.value = r.events)).catch(() => undefined);
});

const canRun = computed(() => props.canEdit && props.edition.status === 'draft');
const latest = computed(() => props.edition.latestForecast);
const shown = computed(() => run.value?.forecast ?? latest.value ?? null);
const applied = computed(() => (run.value ? run.value.applied : latest.value?.appliedAt != null));
// The server decides what makes a suggestion outdated (lines, headcount, supplier; not notes or dates). A fresh run is
// the edition's latest forecast once the page reloaded, so its flag counts; until then only the version tells.
const stale = computed(() => {
  if (!run.value) return latest.value?.stale ?? false;
  if (latest.value?.forecastId === run.value.forecast.forecastId) return latest.value.stale;
  return run.value.version !== props.edition.version;
});
const appliable = computed(() => canRun.value && shown.value?.status === 'ok' && !stale.value && !applied.value);

async function suggest() {
  running.value = true;
  error.value = null;
  staleOnApply.value = false;
  try {
    const forecast = await forecasts.suggestOrder(props.edition.editionId, toRequest(options.value), locale.value as 'de' | 'en');
    run.value = { forecast, version: props.edition.version, applied: false };
  } catch (e) {
    error.value = notify.message(e);
  } finally {
    running.value = false;
  }
}

/** Answers to the open questions become rows of "add varieties", then the suggestion runs again */
function answer(answers: ForecastAnswer[]) {
  for (const a of answers) {
    const variety = assortment.varieties.find((v) => v.name === a.variety && (a.category === null || v.category === a.category));
    const id = variety?.id ?? a.variety;
    const existing = options.value.add.find((row) => row.varietyId === id);
    const row = existing ?? { varietyId: id, articleId: '', mode: 'history' as const, share: null, packages: null };
    row.mode = a.mode;
    row.share = a.mode === 'share' ? a.value : null;
    row.packages = a.mode === 'packages' ? a.value : null;
    if (!existing) options.value.add.push(row);
  }
  void suggest();
}

async function apply() {
  if (!shown.value || applying.value) return;
  if (props.linesDirty && !(await confirm({ title: t('edition.suggest.discardTitle'), message: t('edition.suggest.discardMessage'), confirmLabel: t('edition.suggest.discardConfirm'), danger: true }))) return;
  applying.value = true;
  error.value = null;
  staleOnApply.value = false;
  try {
    await forecasts.applyForecast(shown.value.forecastId, { overwriteManual: overwriteManual.value, keepOthers: keepOthers.value });
    if (run.value) run.value.applied = true;
    notify.success(t('forecast.apply.done'));
    emit('applied');
  } catch (e) {
    if (e instanceof ApiError && e.code === 'forecastStale') staleOnApply.value = true;
    else error.value = notify.message(e);
  } finally {
    applying.value = false;
  }
}

const stored = computed(() => (!run.value && latest.value ? format.dateTime(latest.value.createdAt) : null));
</script>

<template>
  <UiSection :title="t('forecast.title')" :description="canRun ? t('forecast.description') : undefined">
    <template v-if="canRun" #actions>
      <UiButton :loading="running" @click="suggest"><template #icon><Sparkles aria-hidden="true" /></template>{{ shown ? t('forecast.runAgain') : t('forecast.run') }}</UiButton>
    </template>

    <details v-if="canRun" class="options" :open="changeCount(options) > 0">
      <summary>{{ t('forecast.options.title') }}<span v-if="changeCount(options) > 0" class="count"> · {{ t('forecast.options.changed', { count: changeCount(options) }, changeCount(options)) }}</span></summary>
      <ForecastOptionsForm v-model="options" :edition="edition" :events="events" />
    </details>

    <UiAlert v-if="error" variant="error">{{ error }}</UiAlert>

    <template v-if="shown">
      <p v-if="stored" class="muted small">{{ t('forecast.storedAt', { when: stored }) }}</p>
      <UiAlert v-if="applied" variant="success">{{ t('forecast.state.applied') }}</UiAlert>
      <UiAlert v-else-if="stale || staleOnApply" variant="warning" :title="t('forecast.state.staleTitle')">
        {{ t(canRun ? 'forecast.state.staleRun' : 'forecast.state.stale') }}
        <template v-if="canRun" #actions><UiButton size="sm" variant="secondary" :loading="running" @click="suggest">{{ t('forecast.runAgain') }}</UiButton></template>
      </UiAlert>

      <ForecastResultView :forecast="shown" :can-answer="canRun && !stale" :busy="running" @answer="answer" />

      <div v-if="canRun && shown.status === 'ok'" class="apply stack-sm">
        <h3>{{ t('forecast.apply.title') }}</h3>
        <UiCheckbox v-model="overwriteManual" :label="t('forecast.apply.overwriteManual')" :hint="t('forecast.apply.overwriteManualHint')" />
        <UiCheckbox v-model="keepOthers" :label="t('forecast.apply.keepOthers')" :hint="t('forecast.apply.keepOthersHint')" />
        <div><UiButton :loading="applying" :disabled="!appliable" @click="apply">{{ t('forecast.apply.button') }}</UiButton></div>
      </div>
    </template>
    <p v-else-if="!canRun" class="muted">{{ t('forecast.none') }}</p>
  </UiSection>
</template>

<style scoped>
.options > summary {
  cursor: pointer;
  font-weight: 600;
  margin-bottom: var(--space-3);
}

.count {
  font-weight: 400;
  color: var(--muted);
}

.apply {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
</style>
