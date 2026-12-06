<script setup lang="ts">
import { Plug } from '@lucide/vue';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { api, errorText } from '../lib/api.js';

interface Grant {
  id: string;
  client: { name: string; uri: string | null };
  scopes: ('club:read' | 'club:write')[];
  createdAt: string;
  lastUsedAt: string | null;
}

const { t, te, d } = useI18n();
const grants = ref<Grant[] | null>(null);
/** The grant whose "really disconnect?" question is open */
const confirming = ref<string | null>(null);
const busy = ref(false);
const error = ref('');
const message = ref('');

const scopeKey = (scope: string) => (scope === 'club:write' ? 'connect.scope.write' : 'connect.scope.read');

async function load() {
  try {
    grants.value = (await api<{ grants: Grant[] }>('GET', '/api/oauth/grants')).grants;
  } catch (e) {
    error.value = errorText(t, te, e);
  }
}

async function revoke(grant: Grant) {
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    await api('DELETE', `/api/oauth/grants/${grant.id}`);
    confirming.value = null;
    message.value = t('connect.apps.revoked', { client: grant.client.name });
    await load();
  } catch (e) {
    error.value = errorText(t, te, e);
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="card" aria-labelledby="connected-apps">
    <h2 id="connected-apps"><Plug aria-hidden="true" />{{ t('connect.apps.title') }}</h2>
    <p class="muted small">{{ t('connect.apps.hint') }}</p>
    <p v-if="grants && grants.length === 0" class="muted">{{ t('connect.apps.empty') }}</p>
    <ul v-if="grants && grants.length > 0" class="stack">
      <li v-for="grant in grants" :key="grant.id" class="stack">
        <strong>{{ grant.client.name }}</strong>
        <span class="muted small">
          {{ grant.scopes.map((scope) => t(scopeKey(scope))).join(' · ') }}
        </span>
        <span class="muted small">
          {{ t('connect.apps.connectedSince', { date: d(new Date(grant.createdAt), 'date') }) }} ·
          {{ grant.lastUsedAt ? t('connect.apps.lastUsed', { date: d(new Date(grant.lastUsedAt), 'dateTime') }) : t('connect.apps.neverUsed') }}
        </span>
        <div v-if="confirming === grant.id" class="stack" role="alertdialog" :aria-label="t('connect.apps.confirm', { client: grant.client.name })">
          <p class="warning-text">{{ t('connect.apps.confirm', { client: grant.client.name }) }}</p>
          <p class="muted small">{{ t('connect.apps.confirmHint') }}</p>
          <div class="button-row">
            <button type="button" class="button" :disabled="busy" @click="revoke(grant)">{{ t('connect.apps.confirmYes') }}</button>
            <button type="button" class="button secondary" :disabled="busy" @click="confirming = null">{{ t('connect.apps.cancel') }}</button>
          </div>
        </div>
        <div v-else class="button-row">
          <button type="button" class="button secondary small" @click="confirming = grant.id">{{ t('connect.apps.revoke') }}</button>
        </div>
      </li>
    </ul>
    <p v-if="message" class="muted" role="status">{{ message }}</p>
    <p v-if="error" class="warning-text" role="alert">{{ error }}</p>
  </section>
</template>
