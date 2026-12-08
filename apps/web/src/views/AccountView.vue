<script setup lang="ts">
import { LOCALES, type Locale } from '@crate-planner/domain';
import { computed, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useServerError } from '../composables/useServerError.js';
import ConnectedApps from '../components/ConnectedApps.vue';
import { MIN_PASSWORD_LENGTH, usePasswordHint } from '../components/users/passwordStrength.js';
import PageHeader from '../components/ui/PageHeader.vue';
import UiAlert from '../components/ui/UiAlert.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiField from '../components/ui/UiField.vue';
import UiInput from '../components/ui/UiInput.vue';
import UiSection from '../components/ui/UiSection.vue';
import UiSelect from '../components/ui/UiSelect.vue';
import { useDirtyGuard } from '../composables/useDirtyGuard.js';
import { useNotify } from '../composables/useNotify.js';
import * as authApi from '../lib/api/auth.js';
import { useAuthStore } from '../stores/auth.js';

const { t, locale } = useI18n();
const auth = useAuthStore();
const notify = useNotify();
const server = useServerError({ invalidCredentials: 'current' }, () => ({ next: t('account.next'), current: t('account.current') }));

const localeOptions = computed(() => LOCALES.map((value) => ({ value, label: t(`enums.locale.${value}`) })));
const languageBusy = ref(false);
async function changeLocale(value: string) {
  if (value === locale.value) return;
  languageBusy.value = true;
  try {
    await auth.changeLocale(value as Locale);
    // Spoken in the language just chosen
    notify.success(t('account.languageSaved'));
  } catch (e) {
    notify.error(e);
  } finally {
    languageBusy.value = false;
  }
}

const form = reactive({ current: '', next: '', repeat: '' });
const busy = ref(false);
const submitted = ref(false);
const dirty = computed(() => Boolean(form.current || form.next || form.repeat));
useDirtyGuard(dirty);
const { hint: passwordHint } = usePasswordHint(() => form.next);

const currentError = computed(() => server.field('current') ?? (submitted.value && !form.current ? t('account.currentRequired') : undefined));
const nextError = computed(() => (submitted.value && form.next.length < MIN_PASSWORD_LENGTH ? t('users.passwordTooShort', { min: MIN_PASSWORD_LENGTH }) : undefined));
const repeatError = computed(() => (submitted.value && !nextError.value && form.repeat !== form.next ? t('account.mismatch') : undefined));

async function changePassword() {
  submitted.value = true;
  if (currentError.value || nextError.value || repeatError.value) return;
  busy.value = true;
  server.clear();
  try {
    await authApi.changePassword(form.current, form.next);
    Object.assign(form, { current: '', next: '', repeat: '' });
    submitted.value = false;
    notify.success(t('account.changed'));
  } catch (e) {
    server.error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="page">
    <PageHeader :title="t('account.title')" />
    <UiSection v-if="auth.user" :title="t('account.profile')">
      <dl class="facts">
        <div>
          <dt>{{ t('account.username') }}</dt>
          <dd>{{ auth.user.username }}</dd>
        </div>
        <div>
          <dt>{{ t('account.role') }}</dt>
          <dd>{{ t(`enums.role.${auth.user.role}`) }}</dd>
        </div>
        <div>
          <dt>{{ t('account.club') }}</dt>
          <dd>{{ auth.user.club.shortName }}</dd>
        </div>
      </dl>
    </UiSection>

    <UiSection :title="t('account.language')">
      <UiField :label="t('account.languageField')" :hint="t('account.languageHint')">
        <UiSelect :model-value="locale" :options="localeOptions" :disabled="languageBusy" @update:model-value="changeLocale" />
      </UiField>
    </UiSection>

    <UiSection :title="t('account.password')" :description="t('account.hint')">
      <form class="stack password-form" novalidate @submit.prevent="changePassword">
        <UiAlert v-if="server.general()" variant="error">{{ server.general() }}</UiAlert>
        <UiField :label="t('account.current')" :error="currentError" required>
          <UiInput v-model="form.current" type="password" maxlength="500" autocomplete="current-password" />
        </UiField>
        <UiField :label="t('account.next')" :hint="passwordHint" :error="nextError" required>
          <UiInput v-model="form.next" type="password" maxlength="500" autocomplete="new-password" />
        </UiField>
        <UiField :label="t('account.repeat')" :error="repeatError" required>
          <UiInput v-model="form.repeat" type="password" maxlength="500" autocomplete="new-password" />
        </UiField>
        <div>
          <UiButton type="submit" :loading="busy">{{ t('account.save') }}</UiButton>
        </div>
      </form>
    </UiSection>

    <ConnectedApps />
  </div>
</template>

<style scoped>
.facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: var(--space-3);
  margin: 0;
}

.facts dt {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--fg-secondary);
}

.facts dd {
  margin: 0;
}

.password-form {
  max-width: 26rem;
}
</style>
