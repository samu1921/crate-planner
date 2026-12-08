import { defineStore } from 'pinia';
import { ref } from 'vue';

export type ToastKind = 'success' | 'info' | 'error';
export interface Toast {
  id: number;
  kind: ToastKind;
  /** Already translated */
  text: string;
}

const LIFETIME_MS: Record<ToastKind, number> = { success: 4000, info: 5000, error: 9000 };

/** Short messages that disappear by themselves; rendered by `UiToastHost`. Texts are translated by the caller. */
export const useToastsStore = defineStore('toasts', () => {
  const items = ref<Toast[]>([]);
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let nextId = 1;

  function dismiss(id: number) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    items.value = items.value.filter((toast) => toast.id !== id);
  }

  function push(kind: ToastKind, text: string): number {
    // The same message twice in a row (a retry that fails again) replaces the old one instead of stacking
    const same = items.value.find((toast) => toast.kind === kind && toast.text === text);
    if (same) dismiss(same.id);
    const id = nextId++;
    items.value = [...items.value, { id, kind, text }];
    timers.set(id, setTimeout(() => dismiss(id), LIFETIME_MS[kind]));
    return id;
  }

  const success = (text: string) => push('success', text);
  const info = (text: string) => push('info', text);
  const error = (text: string) => push('error', text);

  function clear() {
    for (const id of [...timers.keys()]) dismiss(id);
  }

  return { items, push, success, info, error, dismiss, clear };
});
