<script setup lang="ts">
import { ArrowLeft } from '@lucide/vue';
import type { RouteLocationRaw } from 'vue-router';
import { RouterLink } from 'vue-router';
import { useI18n } from 'vue-i18n';

/**
 * Top of every page: the `<h1>`, optional subtitle, a back link (`back` = where it leads), badges next to the
 * title (slot `meta`) and the page's main buttons (slot `actions`, right-aligned, wraps below on a phone).
 */
defineProps<{ title: string; subtitle?: string; back?: RouteLocationRaw; backLabel?: string }>();
const { t } = useI18n();
</script>

<template>
  <header class="page-header">
    <RouterLink v-if="back" :to="back" class="back"><ArrowLeft aria-hidden="true" />{{ backLabel ?? t('common.back') }}</RouterLink>
    <div class="row">
      <div class="titles">
        <div class="title-line">
          <h1 tabindex="-1">{{ title }}</h1>
          <slot name="meta" />
        </div>
        <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
      </div>
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </div>
  </header>
</template>

<style scoped>
.page-header {
  display: grid;
  gap: var(--space-2);
}

.back {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  justify-self: start;
  font-size: var(--text-sm);
  color: var(--fg-secondary);
  text-decoration: none;
}

.back:hover {
  color: var(--accent);
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}

.titles {
  min-width: 0;
}

.title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

h1 {
  margin: 0;
  overflow-wrap: anywhere;
}

.subtitle {
  margin: 0.15rem 0 0;
  color: var(--muted);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
