<script setup lang="ts">
import { X } from '@lucide/vue';
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

/**
 * Modal dialog. Open it with `v-model:open`. Focus moves into it (the element with `data-autofocus`, else the first
 * focusable one, else the dialog), Tab stays inside, Escape and the close button close it, and focus returns to
 * whatever had it before. The page behind does not scroll. Footer buttons go in the `footer` slot.
 */
const props = withDefaults(defineProps<{ title: string; description?: string; size?: 'sm' | 'md' | 'lg'; dismissable?: boolean }>(), { size: 'md', dismissable: true });
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const titleId = useId();
const descriptionId = useId();
const panel = ref<HTMLElement | null>(null);
let previouslyFocused: HTMLElement | null = null;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const focusable = () => [...(panel.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => !el.hasAttribute('hidden'));

function close() {
  if (!props.dismissable) return;
  open.value = false;
  emit('close');
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation();
    close();
    return;
  }
  if (event.key !== 'Tab') return;
  const items = focusable();
  if (items.length === 0) {
    event.preventDefault();
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !panel.value?.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !panel.value?.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

function lockScroll(locked: boolean) {
  document.documentElement.style.overflow = locked ? 'hidden' : '';
}

watch(
  open,
  async (isOpen) => {
    if (isOpen) {
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      lockScroll(true);
      await nextTick();
      (panel.value?.querySelector<HTMLElement>('[data-autofocus]') ?? focusable().find((el) => !el.classList.contains('close')) ?? panel.value)?.focus();
    } else {
      lockScroll(false);
      previouslyFocused?.focus();
      previouslyFocused = null;
    }
  },
  { immediate: true, flush: 'post' },
);

onBeforeUnmount(() => {
  if (open.value) lockScroll(false);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="ui-dialog-backdrop" @mousedown.self="close">
      <div
        ref="panel"
        class="ui-dialog"
        :class="`size-${size}`"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :aria-labelledby="titleId"
        :aria-describedby="description ? descriptionId : undefined"
        @keydown="onKeydown"
      >
        <header class="head">
          <h2 :id="titleId">{{ title }}</h2>
          <button v-if="dismissable" type="button" class="close" :aria-label="t('common.close')" :title="t('common.close')" @click="close"><X aria-hidden="true" /></button>
        </header>
        <p v-if="description" :id="descriptionId" class="description">{{ description }}</p>
        <div v-if="$slots.default" class="body"><slot /></div>
        <footer v-if="$slots.footer" class="foot"><slot name="footer" /></footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ui-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: var(--space-4);
  background: var(--backdrop);
}

.ui-dialog {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  gap: var(--space-3);
  width: 100%;
  max-height: calc(100dvh - 2rem);
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  color: var(--fg);
  background: var(--surface-raised);
  box-shadow: var(--shadow);
}

.ui-dialog:focus {
  outline: none;
}

.size-sm {
  max-width: 26rem;
}

.size-md {
  max-width: 36rem;
}

.size-lg {
  max-width: 52rem;
}

.head {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: var(--space-3);
}

.head h2 {
  font-size: 1.15rem;
}

.close {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  margin: -0.25rem -0.25rem 0 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius);
  color: var(--fg-secondary);
  background: transparent;
  cursor: pointer;
}

.close:hover {
  background: var(--buffer);
}

.description {
  margin: 0;
  color: var(--fg-secondary);
}

.body {
  min-height: 0;
  /* Room for the focus ring of the first and last control, which overflow would clip */
  margin: -4px;
  padding: 4px;
  overflow-y: auto;
}

.foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
