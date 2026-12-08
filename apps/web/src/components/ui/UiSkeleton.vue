<script setup lang="ts">
/** Placeholder bars while content loads; `lines` bars of the given height, the last one shorter. */
withDefaults(defineProps<{ lines?: number; height?: string }>(), { lines: 3, height: '1rem' });
</script>

<template>
  <div class="ui-skeleton" aria-hidden="true">
    <span v-for="n in lines" :key="n" class="bar" :style="{ height, width: n === lines && lines > 1 ? '60%' : '100%' }" />
  </div>
</template>

<style scoped>
.ui-skeleton {
  display: grid;
  gap: 0.6rem;
}

.bar {
  display: block;
  border-radius: var(--radius-sm);
  background: linear-gradient(90deg, var(--buffer), var(--gridline), var(--buffer));
  background-size: 200% 100%;
  animation: ui-shimmer 1.4s ease-in-out infinite;
}

@keyframes ui-shimmer {
  from {
    background-position: 200% 0;
  }
  to {
    background-position: -200% 0;
  }
}
</style>
