<script setup lang="ts">
/** "Nothing here yet": optional icon (slot `icon`), a title, an explanation and the next action (slot `actions`). */
defineProps<{ title: string; description?: string }>();
</script>

<template>
  <div class="ui-empty">
    <div v-if="$slots.icon" class="icon" aria-hidden="true"><slot name="icon" /></div>
    <p class="title">{{ title }}</p>
    <p v-if="description" class="description">{{ description }}</p>
    <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.ui-empty {
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-4);
  text-align: center;
}

.icon {
  color: var(--muted);
  font-size: 2rem;
}

.title {
  margin: 0;
  font-weight: 600;
}

.description {
  margin: 0;
  max-width: 32rem;
  color: var(--muted);
}

.actions {
  margin-top: var(--space-2);
}
</style>
