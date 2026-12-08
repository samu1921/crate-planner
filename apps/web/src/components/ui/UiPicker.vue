<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useField } from '../ui/fieldContext.js';

export interface PickerOption {
  id: string;
  label: string;
  /** Second line and extra search text, e.g. the package label and variety */
  hint?: string;
}

/**
 * Searchable single choice for long lists: type to filter, arrow keys and Enter to choose, Escape to close.
 * `emptyText` replaces the "no matches" line. The chosen id is the v-model (`''` = nothing). Shows at most 40 matches so the list stays usable on a phone.
 */
defineOptions({ inheritAttrs: false });
const props = defineProps<{ options: readonly PickerOption[]; placeholder?: string; disabled?: boolean; emptyText?: string }>();
const model = defineModel<string>({ default: '' });
const emit = defineEmits<{ pick: [id: string] }>();
const { t } = useI18n();
const field = useField();
const context = computed(() => field?.());
const fallbackId = useId();
const inputId = computed(() => context.value?.id ?? fallbackId);
const listId = `${fallbackId}-list`;

const query = ref('');
const open = ref(false);
const active = ref(0);

const fold = (text: string) => text.toLocaleLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
const selected = computed(() => props.options.find((o) => o.id === model.value));
const matches = computed(() => {
  const words = fold(query.value).split(/\s+/).filter(Boolean);
  const list = words.length === 0 ? props.options : props.options.filter((o) => words.every((w) => fold(`${o.label} ${o.hint ?? ''}`).includes(w)));
  return list.slice(0, 40);
});

function show() {
  if (props.disabled) return;
  open.value = true;
  active.value = 0;
}

function choose(option: PickerOption) {
  model.value = option.id;
  emit('pick', option.id);
  query.value = '';
  open.value = false;
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!open.value) return show();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active.value = (active.value + step + matches.value.length) % Math.max(matches.value.length, 1);
  } else if (event.key === 'Enter' && open.value) {
    event.preventDefault();
    const option = matches.value[active.value];
    if (option) choose(option);
  } else if (event.key === 'Escape' && open.value) {
    event.stopPropagation();
    open.value = false;
  }
}

function onInput(event: Event) {
  query.value = (event.target as HTMLInputElement).value;
  open.value = true;
  active.value = 0;
}
</script>

<template>
  <div class="picker">
    <input
      v-bind="$attrs"
      :id="inputId"
      class="ui-control"
      type="text"
      role="combobox"
      autocomplete="off"
      aria-autocomplete="list"
      :aria-expanded="open"
      :aria-controls="listId"
      :aria-activedescendant="open && matches[active] ? `${listId}-${active}` : undefined"
      :aria-invalid="context?.invalid || undefined"
      :aria-describedby="context?.describedBy"
      :placeholder="selected && !open ? selected.label : placeholder"
      :value="open ? query : (selected?.label ?? '')"
      :disabled="disabled"
      @focus="show"
      @click="show"
      @input="onInput"
      @keydown="onKeydown"
      @blur="open = false"
    />
    <ul v-show="open" :id="listId" class="list" role="listbox">
      <li v-for="(option, index) in matches" :id="`${listId}-${index}`" :key="option.id" role="option" :aria-selected="option.id === model" :class="{ active: index === active }" @mousedown.prevent="choose(option)">
        <span class="label">{{ option.label }}</span>
        <span v-if="option.hint" class="hint">{{ option.hint }}</span>
      </li>
      <li v-if="matches.length === 0" class="none" role="presentation">{{ emptyText ?? t('common.noMatches') }}</li>
    </ul>
  </div>
</template>

<style scoped>
.picker {
  position: relative;
  min-width: 0;
}

.list {
  position: absolute;
  inset-inline: 0;
  z-index: 20;
  max-height: 16rem;
  margin: 0.2rem 0 0;
  padding: 0.25rem;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface-raised);
  box-shadow: var(--shadow);
}

li {
  display: grid;
  gap: 0.05rem;
  padding: 0.4rem 0.6rem;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

li.active {
  background: var(--selected);
}

li[aria-selected='true'] .label {
  font-weight: 700;
}

.hint,
.none {
  font-size: var(--text-sm);
  color: var(--muted);
}

.none {
  cursor: default;
}
</style>
