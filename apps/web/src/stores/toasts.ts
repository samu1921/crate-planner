import { defineStore } from 'pinia';
import { ref } from 'vue';
import { i18n } from '../i18n.js';
import { errorMessage } from '../lib/errors.js';

export type ToastKind = 'success' | 'info' | 'error';

/** A parameter is plain, or `{ key }` for a label that is itself translated (e.g. an enum value). */
export type ToastParam = string | number | { key: string };
export type ToastParams = Record<string, ToastParam>;

/**
 * What a toast says. Keys and errors, never finished text: a toast outlives a language switch and is translated
 * again each time it renders.
 */
export type ToastMessage = { key: string; params?: ToastParams } | { error: unknown; fields?: Record<string, string> };

export interface Toast {
  id: number;
  kind: ToastKind;
  message: ToastMessage;
  /** Translated in the current UI language (reactive to a language switch) */
  readonly text: string;
}

const LIFETIME_MS: Record<ToastKind, number> = { success: 4000, info: 5000, error: 9000 };

function translate(message: ToastMessage): string {
  const { t, te } = i18n.global;
  if ('error' in message) return errorMessage(message.error, t, { has: te, ...(message.fields && { fields: message.fields }) });
  const params = Object.fromEntries(Object.entries(message.params ?? {}).map(([name, value]) => [name, typeof value === 'object' ? t(value.key) : value]));
  return t(message.key, params);
}

/** What makes two messages "the same" for de-duplication: independent of the language. */
function signature(kind: ToastKind, message: ToastMessage): string {
  if ('error' in message) {
    const code = (message.error as { code?: unknown } | null)?.code;
    return `${kind}|error|${typeof code === 'string' ? code : 'unknown'}|${JSON.stringify(message.fields ?? {})}`;
  }
  return `${kind}|${message.key}|${JSON.stringify(message.params ?? {})}`;
}

/** Short messages that disappear by themselves; rendered by `UiToastHost`. Callers pass i18n keys, not text. */
export const useToastsStore = defineStore('toasts', () => {
  const items = ref<Toast[]>([]);
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  const signatures = new Map<number, string>();
  let nextId = 1;

  function dismiss(id: number) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    signatures.delete(id);
    items.value = items.value.filter((toast) => toast.id !== id);
  }

  function push(kind: ToastKind, message: ToastMessage): number {
    // The same message twice in a row (a retry that fails again) replaces the old one instead of stacking
    const sig = signature(kind, message);
    for (const [existing, existingSig] of signatures) if (existingSig === sig) dismiss(existing);
    const id = nextId++;
    items.value = [...items.value, { id, kind, message, get text() { return translate(message); } }];
    signatures.set(id, sig);
    timers.set(id, setTimeout(() => dismiss(id), LIFETIME_MS[kind]));
    return id;
  }

  const success = (key: string, params?: ToastParams) => push('success', { key, ...(params && { params }) });
  const info = (key: string, params?: ToastParams) => push('info', { key, ...(params && { params }) });
  const error = (key: string, params?: ToastParams) => push('error', { key, ...(params && { params }) });
  const failure = (cause: unknown, fields?: Record<string, string>) => push('error', { error: cause, ...(fields && { fields }) });

  function clear() {
    for (const id of [...timers.keys()]) dismiss(id);
  }

  return { items, push, success, info, error, failure, dismiss, clear };
});
