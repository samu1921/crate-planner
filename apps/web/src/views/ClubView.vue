<script setup lang="ts">
import { LOCALES, type Locale } from '@crate-planner/domain';
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import AuditLog from '../components/club/AuditLog.vue';
import LogoUpload from '../components/club/LogoUpload.vue';
import PageHeader from '../components/ui/PageHeader.vue';
import UiAlert from '../components/ui/UiAlert.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiField from '../components/ui/UiField.vue';
import UiInput from '../components/ui/UiInput.vue';
import UiLoadState from '../components/ui/UiLoadState.vue';
import UiSection from '../components/ui/UiSection.vue';
import UiSelect from '../components/ui/UiSelect.vue';
import UiTextarea from '../components/ui/UiTextarea.vue';
import { useAsync } from '../composables/useAsync.js';
import { useDirtyGuard } from '../composables/useDirtyGuard.js';
import { useNotify } from '../composables/useNotify.js';
import { ApiError } from '../lib/http.js';
import { useClubStore } from '../stores/club.js';

const DEFAULT_TIMEZONE = 'Europe/Berlin';

const { t } = useI18n();
const club = useClubStore();
const notify = useNotify();
const state = useAsync(() => club.ensure());

const blank = () => ({
  name: '',
  shortName: '',
  legalName: '',
  ordererName: '',
  ordererPhone: '',
  ordererEmail: '',
  orderNumberPrefix: '',
  standardNote: '',
  timezone: DEFAULT_TIMEZONE,
  defaultLocale: 'de' as Locale,
});
const form = reactive(blank());
const snapshot = ref(JSON.stringify(form));
const busy = ref(false);
const submitted = ref(false);
const saveError = ref<unknown>(null);
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);
useDirtyGuard(dirty);

watch(
  () => club.club,
  (current) => {
    // Edits in progress survive a refresh of the store; a save replaces the snapshot itself
    if (!current || dirty.value) return;
    load();
  },
  { immediate: true },
);

function load() {
  const c = club.club;
  if (!c) return;
  Object.assign(form, {
    name: c.name,
    shortName: c.shortName,
    legalName: c.legalName ?? '',
    ordererName: c.ordererName ?? '',
    ordererPhone: c.ordererPhone ?? '',
    ordererEmail: c.ordererEmail ?? '',
    orderNumberPrefix: c.orderNumberPrefix,
    standardNote: c.standardNote ?? '',
    timezone: c.timezone,
    defaultLocale: c.defaultLocale,
  });
  snapshot.value = JSON.stringify(form);
}

/** Every zone the browser knows, plus the club's own value should the browser's list lack it (e.g. "UTC") */
const timezoneOptions = computed(() => {
  const zones = new Set<string>([...Intl.supportedValuesOf('timeZone'), DEFAULT_TIMEZONE, ...(form.timezone ? [form.timezone] : [])]);
  return [...zones].sort().map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') }));
});
const localeOptions = computed(() => LOCALES.map((value) => ({ value, label: t(`enums.locale.${value}`) })));

const required = (value: string) => (submitted.value && !value.trim() ? t('club.required') : undefined);
const nameError = computed(() => required(form.name));
const shortNameError = computed(() => required(form.shortName));
const prefixError = computed(() => required(form.orderNumberPrefix));
const emailError = computed(() => (submitted.value && form.ordererEmail.trim() && !/^\S+@\S+\.\S+$/.test(form.ordererEmail.trim()) ? t('club.emailInvalid') : undefined));
const hasErrors = computed(() => Boolean(nameError.value || shortNameError.value || prefixError.value || emailError.value));
const errorText = computed(() => {
  if (!saveError.value) return undefined;
  const labels = { name: t('club.fields.name'), shortName: t('club.fields.shortName'), ordererEmail: t('club.fields.ordererEmail'), orderNumberPrefix: t('club.fields.orderNumberPrefix'), timezone: t('club.fields.timezone') };
  return notify.message(saveError.value, saveError.value instanceof ApiError ? labels : undefined);
});

async function save() {
  submitted.value = true;
  if (hasErrors.value) return;
  busy.value = true;
  saveError.value = null;
  const optional = (value: string) => value.trim() || null;
  try {
    await club.update({
      name: form.name.trim(),
      shortName: form.shortName.trim(),
      legalName: optional(form.legalName),
      ordererName: optional(form.ordererName),
      ordererPhone: optional(form.ordererPhone),
      ordererEmail: optional(form.ordererEmail),
      orderNumberPrefix: form.orderNumberPrefix.trim(),
      standardNote: optional(form.standardNote),
      timezone: form.timezone,
      defaultLocale: form.defaultLocale,
    });
    load();
    submitted.value = false;
    notify.success(t('club.saved'));
  } catch (e) {
    saveError.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="page">
    <PageHeader :title="t('club.title')" :subtitle="t('club.subtitle')" />
    <UiLoadState :loading="state.loading.value" :error="state.error.value" :ready="state.loaded.value" @retry="state.retry">
      <form class="stack-lg" novalidate @submit.prevent="save">
        <UiAlert v-if="errorText" variant="error">{{ errorText }}</UiAlert>
        <UiSection :title="t('club.sections.identity')" :description="t('club.sections.identityDescription')">
          <div class="grid-2">
            <UiField :label="t('club.fields.name')" :error="nameError" required>
              <UiInput v-model="form.name" maxlength="200" autocomplete="off" />
            </UiField>
            <UiField :label="t('club.fields.shortName')" :hint="t('club.fields.shortNameHint')" :error="shortNameError" required>
              <UiInput v-model="form.shortName" maxlength="100" autocomplete="off" />
            </UiField>
          </div>
          <UiField :label="t('club.fields.legalName')" :hint="t('club.fields.legalNameHint')">
            <UiInput v-model="form.legalName" maxlength="200" autocomplete="off" />
          </UiField>
        </UiSection>

        <UiSection :title="t('club.sections.orderer')" :description="t('club.sections.ordererDescription')">
          <div class="grid-3">
            <UiField :label="t('club.fields.ordererName')">
              <UiInput v-model="form.ordererName" maxlength="200" autocomplete="off" />
            </UiField>
            <UiField :label="t('club.fields.ordererPhone')">
              <UiInput v-model="form.ordererPhone" type="tel" maxlength="100" autocomplete="off" />
            </UiField>
            <UiField :label="t('club.fields.ordererEmail')" :error="emailError">
              <UiInput v-model="form.ordererEmail" type="email" maxlength="200" autocomplete="off" />
            </UiField>
          </div>
        </UiSection>

        <UiSection :title="t('club.sections.orders')">
          <div class="grid-2">
            <UiField :label="t('club.fields.orderNumberPrefix')" :hint="t('club.fields.orderNumberPrefixHint', { example: `${form.orderNumberPrefix.trim() || 'XX'}-20261211` })" :error="prefixError" required>
              <UiInput v-model="form.orderNumberPrefix" maxlength="10" autocomplete="off" />
            </UiField>
            <UiField :label="t('club.fields.defaultLocale')" :hint="t('club.fields.defaultLocaleHint')">
              <UiSelect v-model="form.defaultLocale" :options="localeOptions" />
            </UiField>
          </div>
          <UiField :label="t('club.fields.timezone')" :hint="t('club.fields.timezoneHint')">
            <UiSelect v-model="form.timezone" :options="timezoneOptions" />
          </UiField>
          <UiField :label="t('club.fields.standardNote')" :hint="t('club.fields.standardNoteHint')">
            <UiTextarea v-model="form.standardNote" :rows="3" maxlength="2000" :placeholder="t('pdf.defaultStandardNote')" />
          </UiField>
        </UiSection>

        <div class="cluster end">
          <UiButton type="submit" :loading="busy" :disabled="!dirty">{{ t('common.save') }}</UiButton>
        </div>
      </form>

      <UiSection :title="t('club.logo.title')" :description="t('club.logo.description')">
        <LogoUpload />
      </UiSection>

      <UiSection :title="t('club.audit.title')" :description="t('club.audit.description')">
        <AuditLog />
      </UiSection>
    </UiLoadState>
  </div>
</template>
