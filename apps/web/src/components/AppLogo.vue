<script setup lang="ts">
/** The crate-planner mark: a drinks crate with a bottle neck on top. Takes the accent colour of the page. */
defineProps<{ size?: number }>();
</script>

<template>
  <svg class="app-logo" :width="size ?? 28" :height="size ?? 28" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <rect width="32" height="32" rx="8" fill="currentColor" />
    <path d="M7 12h18v12H7zM7 18h18M13 12v12M19 12v12" fill="none" stroke="var(--accent-contrast, #fff)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M12 8.5h8" stroke="var(--accent-contrast, #fff)" stroke-width="2" stroke-linecap="round" />
  </svg>
</template>
