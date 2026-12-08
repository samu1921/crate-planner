<script setup lang="ts">
/** A bordered surface for grouping content. `flush` removes the padding (for a table that should touch the edges). */
defineProps<{ flush?: boolean }>();
</script>

<template>
  <div class="ui-card" :class="{ flush }"><slot /></div>
</template>

<style scoped>
.ui-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.flush {
  padding: 0;
  overflow: hidden;
}
.ui-card > :deep(p) {
  margin: 0;
}
</style>
