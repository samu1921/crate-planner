<script setup lang="ts" generic="T extends Record<string, any>">
import { computed } from 'vue';

export interface TableColumn {
  key: string;
  /** Already translated: column header, and the label of the cell when the table stacks on a narrow screen */
  label: string;
  align?: 'start' | 'end' | 'center';
  /** The cell that names the row (rendered as `<th scope="row">`); it becomes the card title when stacked */
  rowHeader?: boolean;
  /** Hide the label visually (action columns); screen readers still get it */
  labelHidden?: boolean;
}

/**
 * Data table that turns into a list of cards when its own container is narrow (not the window: a table inside a
 * narrow card stacks too). Describe `columns`, pass `rows`; render a cell yourself with the slot `cell-<key>`
 * (props `row`, `value`), e.g. `<template #cell-actions="{ row }">`. `caption` names the table for screen readers.
 * With `stack="never"` it scrolls sideways instead.
 */
const props = withDefaults(
  defineProps<{
    columns: readonly TableColumn[];
    rows: readonly T[];
    caption: string;
    rowKey: keyof T | ((row: T) => string);
    stack?: 'auto' | 'never';
    rowClass?: (row: T) => string | undefined;
  }>(),
  { stack: 'auto' },
);

const keyOf = (row: T): string => String(typeof props.rowKey === 'function' ? props.rowKey(row) : row[props.rowKey]);
const alignClass = (column: TableColumn) => (column.align && column.align !== 'start' ? `align-${column.align}` : undefined);
const stacks = computed(() => props.stack === 'auto');
</script>

<template>
  <div class="ui-table-wrap" :class="{ 'ui-table--stack': stacks }">
    <table class="ui-table">
      <caption class="visually-hidden">{{ caption }}</caption>
      <thead>
        <tr>
          <th v-for="column in columns" :key="column.key" scope="col" :class="alignClass(column)">
            <span :class="{ 'visually-hidden': column.labelHidden }">{{ column.label }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="keyOf(row)" :class="rowClass?.(row)">
          <template v-for="column in columns" :key="column.key">
            <th v-if="column.rowHeader" scope="row" :class="alignClass(column)" :data-label="column.label" class="row-header">
              <slot :name="`cell-${column.key}`" :row="row" :value="row[column.key]">{{ row[column.key] }}</slot>
            </th>
            <td v-else :class="[alignClass(column), { 'no-label': column.labelHidden }]" :data-label="column.label">
              <slot :name="`cell-${column.key}`" :row="row" :value="row[column.key]">{{ row[column.key] }}</slot>
            </td>
          </template>
        </tr>
        <tr v-if="rows.length === 0 && $slots.empty" class="empty-row">
          <td :colspan="columns.length"><slot name="empty" /></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.ui-table-wrap {
  container-type: inline-size;
  overflow-x: auto;
}

.ui-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.92rem;
}

.ui-table th,
.ui-table td {
  padding: 0.5rem 0.65rem;
  border-bottom: 1px solid var(--gridline);
  text-align: start;
  vertical-align: middle;
}

.ui-table thead th {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}

.ui-table .row-header {
  font-weight: 600;
}

.ui-table .align-end {
  text-align: end;
  font-variant-numeric: tabular-nums;
}

.ui-table .align-center {
  text-align: center;
}

.ui-table tbody tr:hover:not(.empty-row) {
  background: var(--buffer);
}

/* Narrow container: one card per row, each cell with its label in front */
@container (max-width: 38rem) {
  .ui-table--stack .ui-table,
  .ui-table--stack .ui-table tbody,
  .ui-table--stack .ui-table tr,
  .ui-table--stack .ui-table td,
  .ui-table--stack .ui-table .row-header {
    display: block;
  }

  .ui-table--stack .ui-table thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .ui-table--stack .ui-table tbody tr {
    margin-bottom: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }

  .ui-table--stack .ui-table td,
  .ui-table--stack .ui-table .row-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 0.3rem 0;
    border-bottom: 1px solid var(--gridline);
    text-align: end;
  }

  .ui-table--stack .ui-table td:last-child {
    border-bottom: 0;
  }

  .ui-table--stack .ui-table td::before,
  .ui-table--stack .ui-table .row-header::before {
    content: attr(data-label);
    flex: none;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--muted);
    text-align: start;
  }

  /* The row header is the card's title: full width, no label */
  .ui-table--stack .ui-table .row-header {
    justify-content: flex-start;
    font-size: 1rem;
    text-align: start;
  }

  .ui-table--stack .ui-table .row-header::before,
  .ui-table--stack .ui-table td.no-label::before {
    display: none;
  }

  /* Cells without a label (action buttons) sit at the card's right edge */
  .ui-table--stack .ui-table td.no-label {
    justify-content: flex-end;
    flex-wrap: wrap;
  }
}
</style>
