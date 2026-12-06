<script setup lang="ts">
import type { Role } from '@crate-planner/domain';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { ApiError, api, errorText } from '../lib/api.js';

interface ConsentRequest {
  client: { name: string; uri: string | null; redirectHost: string };
  scopes: ('club:read' | 'club:write')[];
  grantable: ('club:read' | 'club:write')[];
  previouslyGranted: boolean;
  user: { username: string; role: Role; club: string };
}

const { t, te } = useI18n();
const route = useRoute();
const requestId = String(route.params.requestId);

const request = ref<ConsentRequest | null>(null);
const state = ref<'loading' | 'ready' | 'expired' | 'failed' | 'redirecting'>('loading');
const busy = ref(false);
const error = ref('');

const viewerOnly = computed(() => request.value?.scopes.includes('club:write') && !request.value.grantable.includes('club:write'));
const nothingGrantable = computed(() => request.value?.grantable.length === 0);
const scopeKey = (scope: string) => (scope === 'club:write' ? 'connect.scope.write' : 'connect.scope.read');
// Only an https website is shown as a link; a CIMD document could name anything else
const clientLink = computed(() => (request.value?.client.uri?.startsWith('https://') ? request.value.client.uri : null));

onMounted(async () => {
  try {
    request.value = await api<ConsentRequest>('GET', `/api/oauth/requests/${requestId}`);
    state.value = 'ready';
  } catch (e) {
    // Unknown, expired and already decided requests look the same on purpose
    if (e instanceof ApiError && e.status === 404) state.value = 'expired';
    else {
      state.value = 'failed';
      error.value = errorText(t, te, e);
    }
  }
});

async function decide(approve: boolean) {
  busy.value = true;
  error.value = '';
  try {
    const { redirectTo } = await api<{ redirectTo: string }>('POST', `/api/oauth/requests/${requestId}`, { approve });
    state.value = 'redirecting';
    window.location.assign(redirectTo);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) state.value = 'expired';
    else error.value = errorText(t, te, e);
    busy.value = false;
  }
}
</script>

<template>
  <div class="page stack">
    <h1>{{ t('connect.title') }}</h1>

    <section v-if="state === 'loading'" class="card" aria-busy="true">
      <p class="muted">{{ t('connect.loading') }}</p>
    </section>

    <section v-else-if="state === 'expired'" class="card">
      <p class="warning-text" role="alert">{{ t('connect.expired') }}</p>
    </section>

    <section v-else-if="state === 'failed'" class="card">
      <p class="warning-text" role="alert">{{ error }}</p>
    </section>

    <section v-else-if="state === 'redirecting'" class="card">
      <p class="muted" role="status">{{ t('connect.redirecting') }}</p>
    </section>

    <section v-else-if="request" class="card" aria-labelledby="connect-intro">
      <p id="connect-intro">
        <strong>{{ t('connect.intro', { client: request.client.name, club: request.user.club }) }}</strong>
      </p>
      <p v-if="clientLink" class="small">
        <a :href="clientLink" target="_blank" rel="noopener noreferrer" class="plain-link">{{ t('connect.uri') }}</a>
      </p>
      <p class="muted small">
        {{ t('connect.signedInAs', { username: request.user.username, role: t(`enums.role.${request.user.role}`), club: request.user.club }) }}
      </p>

      <h2>{{ t('connect.permissions') }}</h2>
      <ul>
        <li v-for="scope in request.scopes" :key="scope" :class="{ muted: !request.grantable.includes(scope) }">
          {{ t(scopeKey(scope)) }}
        </li>
      </ul>
      <p v-if="nothingGrantable" class="warning-text">{{ t('connect.nothingGrantable') }}</p>
      <p v-else-if="viewerOnly" class="muted small">{{ t('connect.viewerNote') }}</p>
      <p v-if="request.previouslyGranted" class="muted small">{{ t('connect.previouslyGranted') }}</p>
      <p class="muted small">{{ t('connect.redirectHost', { host: request.client.redirectHost }) }}</p>

      <p v-if="error" class="warning-text" role="alert">{{ error }}</p>
      <div class="button-row">
        <button type="button" class="button" :disabled="busy || nothingGrantable" @click="decide(true)">
          {{ busy ? t('connect.working') : t('connect.approve') }}
        </button>
        <button type="button" class="button secondary" :disabled="busy" @click="decide(false)">{{ t('connect.deny') }}</button>
      </div>
    </section>
  </div>
</template>
