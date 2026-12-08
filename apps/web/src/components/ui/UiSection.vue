<script setup lang="ts">
import { useId } from 'vue';

/** A card with a heading (`<h2>`), optional description and header buttons (slot `actions`), then the content. */
defineProps<{ title: string; description?: string }>();
const id = useId();
</script>

<template>
  <section class="ui-section" :aria-labelledby="id">
    <div class="head">
      <div class="titles">
        <h2 :id="id">{{ title }}</h2>
        <p v-if="description" class="description">{{ description }}</p>
      </div>
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </div>
    <slot />
  </section>
</template>

<style scoped>
.ui-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
}

.description {
  margin: 0.15rem 0 0;
  font-size: var(--text-sm);
  color: var(--muted);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.ui-section > :deep(p) {
  margin: 0;
}
</style>
