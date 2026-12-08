<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, X } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import { useToastsStore, type ToastKind } from '../../stores/toasts.js';

/** Shows the toasts of the toasts store as a live region at the bottom of the screen. Mounted once, by the app shell. */
const { t } = useI18n();
const toasts = useToastsStore();
const icons: Record<ToastKind, typeof Info> = { success: CircleCheck, info: Info, error: CircleAlert };
</script>

<template>
  <section class="ui-toasts" :aria-label="t('common.notifications')">
    <!-- Errors interrupt (assertive), the rest wait for a pause -->
    <div v-for="toast in toasts.items" :key="toast.id" class="toast" :class="`kind-${toast.kind}`" :role="toast.kind === 'error' ? 'alert' : 'status'">
      <component :is="icons[toast.kind]" class="lucide" aria-hidden="true" />
      <span class="text">{{ toast.text }}</span>
      <button type="button" class="dismiss" :aria-label="t('common.dismiss')" :title="t('common.dismiss')" @click="toasts.dismiss(toast.id)"><X aria-hidden="true" /></button>
    </div>
  </section>
</template>

<style scoped>
.ui-toasts {
  position: fixed;
  inset: auto 0 calc(var(--bottom-nav-height) + env(safe-area-inset-bottom) + 0.75rem);
  z-index: 80;
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  pointer-events: none;
}

.toast {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  max-width: min(32rem, 100%);
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
  border: 1px solid var(--tone-border);
  border-radius: var(--radius-lg);
  color: var(--tone-fg);
  background: var(--surface-raised);
  box-shadow: var(--shadow);
  pointer-events: auto;
}

.kind-success {
  --tone-fg: var(--success-fg);
  --tone-border: var(--success-border);
}

.kind-info {
  --tone-fg: var(--info-fg);
  --tone-border: var(--info-border);
}

.kind-error {
  --tone-fg: var(--danger-fg);
  --tone-border: var(--danger-border);
}

.text {
  color: var(--fg);
  overflow-wrap: anywhere;
}

.dismiss {
  display: grid;
  place-items: center;
  flex: none;
  width: 1.75rem;
  height: 1.75rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius);
  color: var(--fg-secondary);
  background: transparent;
  cursor: pointer;
}

.dismiss:hover {
  background: var(--buffer);
}
</style>
