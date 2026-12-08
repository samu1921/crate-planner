<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { RouterLink } from 'vue-router';

export interface TabItem {
  key: string;
  /** Already translated */
  label: string;
  /** Router mode: the tab is a link to this location */
  to?: RouteLocationRaw;
  count?: number;
}

/**
 * Tabs. With `to` on the items they are navigation links (the route is the state, the back button works) and the
 * active one gets `aria-current="page"`; give `v-model` the active key when the route cannot tell (e.g. a default tab).
 * Without `to` they are in-page tabs (`role="tab"`, arrow keys) controlling a panel you render yourself with
 * `id="tab-panel-<key>"`. `label` names the group.
 */
const props = defineProps<{ tabs: readonly TabItem[]; label: string }>();
const model = defineModel<string>();
const list = ref<HTMLElement | null>(null);
const routed = computed(() => props.tabs.some((tab) => tab.to));

async function onKeydown(event: KeyboardEvent, index: number) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (!step && event.key !== 'Home' && event.key !== 'End') return;
  event.preventDefault();
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? props.tabs.length - 1 : (index + step + props.tabs.length) % props.tabs.length;
  model.value = props.tabs[target]!.key;
  await nextTick();
  list.value?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus();
}
</script>

<template>
  <nav v-if="routed" class="ui-tabs" :aria-label="label">
    <RouterLink v-for="tab in tabs" :key="tab.key" v-slot="{ href, navigate, isExactActive }" :to="tab.to ?? ''" custom>
      <a :href="href" class="tab" :class="{ active: model ? model === tab.key : isExactActive }" :aria-current="(model ? model === tab.key : isExactActive) ? 'page' : undefined" @click="navigate">
        {{ tab.label }}<span v-if="tab.count !== undefined" class="count">{{ tab.count }}</span>
      </a>
    </RouterLink>
  </nav>
  <div v-else ref="list" class="ui-tabs" role="tablist" :aria-label="label">
    <button
      v-for="(tab, index) in tabs"
      :key="tab.key"
      type="button"
      class="tab"
      :class="{ active: model === tab.key }"
      role="tab"
      :aria-selected="model === tab.key"
      :aria-controls="`tab-panel-${tab.key}`"
      :tabindex="model === tab.key ? 0 : -1"
      @click="model = tab.key"
      @keydown="onKeydown($event, index)"
    >
      {{ tab.label }}<span v-if="tab.count !== undefined" class="count">{{ tab.count }}</span>
    </button>
  </div>
</template>

<style scoped>
.ui-tabs {
  display: flex;
  gap: var(--space-1);
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
}

.tab {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  margin-bottom: -1px;
  padding: 0.5rem 0.9rem;
  border: 0;
  border-bottom: 2px solid transparent;
  font: inherit;
  color: var(--fg-secondary);
  background: transparent;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}

.tab:hover {
  color: var(--fg);
}

.tab.active {
  border-bottom-color: var(--accent);
  font-weight: 600;
  color: var(--fg);
}

.count {
  padding: 0 0.4rem;
  border-radius: 999px;
  font-size: var(--text-xs);
  background: var(--buffer);
}
</style>
