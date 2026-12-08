<script setup lang="ts">
import type { EditionStatus } from '@crate-planner/domain';
import { useI18n } from 'vue-i18n';

/** The edition's status as a coloured pill (`enums.editionStatus.*`): draft grey, ordered blue, delivered amber, settled green. */
defineProps<{ status: EditionStatus }>();
const { t } = useI18n();
</script>

<template>
  <span class="edition-status" :class="`status-${status}`">{{ t(`enums.editionStatus.${status}`) }}</span>
</template>

<style scoped>
.edition-status {
  display: inline-block;
  padding: 0.05rem 0.55rem;
  border-radius: 999px;
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

.status-draft {
  color: var(--status-draft-fg);
  background: var(--status-draft-bg);
}

.status-ordered {
  color: var(--status-ordered-fg);
  background: var(--status-ordered-bg);
}

.status-delivered {
  color: var(--status-delivered-fg);
  background: var(--status-delivered-bg);
}

.status-settled {
  color: var(--status-settled-fg);
  background: var(--status-settled-bg);
}
</style>
