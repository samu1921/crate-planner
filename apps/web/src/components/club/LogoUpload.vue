<script setup lang="ts">
import { ImageUp, Trash2 } from '@lucide/vue';
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useConfirm } from '../../composables/useConfirm.js';
import { useNotify } from '../../composables/useNotify.js';
import { useClubStore } from '../../stores/club.js';
import UiAlert from '../ui/UiAlert.vue';
import UiButton from '../ui/UiButton.vue';

/**
 * Shows the club logo and replaces or removes it. A chosen file is uploaded at once (it has its own endpoint, unlike
 * the settings form), after the size check the server would repeat: it rejects more than 1 MB.
 */
const MAX_BYTES = 1024 * 1024;
const ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml';

const { t } = useI18n();
const club = useClubStore();
const notify = useNotify();
const { confirm } = useConfirm();
const inputId = useId();
const input = ref<HTMLInputElement | null>(null);
const busy = ref(false);
const error = ref('');
const hasLogo = computed(() => club.logoUrl !== null);

async function onFile(event: Event) {
  const element = event.target as HTMLInputElement;
  const file = element.files?.[0];
  element.value = '';
  if (!file) return;
  error.value = '';
  if (!ACCEPT.split(',').includes(file.type)) {
    error.value = t('club.logo.wrongType');
    return;
  }
  if (file.size > MAX_BYTES) {
    error.value = t('errors.imageTooLarge');
    return;
  }
  busy.value = true;
  try {
    await club.uploadLogo(file);
    notify.success(t('club.logo.saved'));
  } catch (e) {
    error.value = notify.message(e);
  } finally {
    busy.value = false;
  }
}

async function removeLogo() {
  error.value = '';
  if (!(await confirm({ title: t('club.logo.removeTitle'), message: t('club.logo.removeMessage'), confirmLabel: t('common.remove'), danger: true }))) return;
  busy.value = true;
  try {
    await club.removeLogo();
    notify.success(t('club.logo.removed'));
  } catch (e) {
    error.value = notify.message(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="logo-upload">
    <div class="preview" :class="{ empty: !hasLogo }">
      <img v-if="club.logoUrl" :src="club.logoUrl" :alt="t('club.logo.alt', { name: club.club?.name ?? '' })" />
      <span v-else class="muted small">{{ t('club.logo.none') }}</span>
    </div>
    <div class="stack-sm controls">
      <div class="cluster">
        <UiButton variant="secondary" :loading="busy" @click="input?.click()"><template #icon><ImageUp aria-hidden="true" /></template>{{ hasLogo ? t('club.logo.replace') : t('club.logo.upload') }}</UiButton>
        <UiButton v-if="hasLogo" variant="ghost" :disabled="busy" @click="removeLogo"><template #icon><Trash2 aria-hidden="true" /></template>{{ t('club.logo.remove') }}</UiButton>
      </div>
      <label :for="inputId" class="visually-hidden">{{ t('club.logo.fileLabel') }}</label>
      <input :id="inputId" ref="input" type="file" class="visually-hidden" :accept="ACCEPT" tabindex="-1" @change="onFile" />
      <p class="muted small">{{ t('club.logo.hint') }}</p>
      <UiAlert v-if="error" variant="error">{{ error }}</UiAlert>
    </div>
  </div>
</template>

<style scoped>
.logo-upload {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
  align-items: flex-start;
}

.preview {
  display: grid;
  place-items: center;
  width: 9rem;
  height: 6rem;
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  /* Logos with a transparent background stay visible in dark mode */
  background: #ffffff;
}

.preview.empty {
  border-style: dashed;
  background: transparent;
}

.preview img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.controls {
  flex: 1 1 14rem;
  min-width: 0;
}

.controls p {
  margin: 0;
}
</style>
