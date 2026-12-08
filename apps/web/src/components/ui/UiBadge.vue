<script setup lang="ts">
/** Small status pill. `tone` picks the colours; the text is the default slot. */
withDefaults(defineProps<{ tone?: 'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger' }>(), { tone: 'neutral' });
</script>

<template>
  <span class="ui-badge" :class="`tone-${tone}`"><slot /></span>
</template>

<style scoped>
.ui-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.05rem 0.55rem;
  border-radius: 999px;
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

.tone-neutral {
  color: var(--fg-secondary);
  background: var(--buffer);
}

.tone-accent {
  color: var(--accent);
  background: var(--selected);
}

.tone-info {
  color: var(--info-fg);
  background: var(--info-bg);
}

.tone-success {
  color: var(--success-fg);
  background: var(--success-bg);
}

.tone-warning {
  color: var(--warning-fg);
  background: var(--warning-bg);
}

.tone-danger {
  color: var(--danger-fg);
  background: var(--danger-bg);
}
</style>
