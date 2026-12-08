import { ref } from 'vue';

export interface ConfirmOptions {
  /** Already translated */
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Styles the confirm button as destructive */
  danger?: boolean;
}

interface Pending extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

/** The open question, rendered once by `UiConfirmDialog` in the app shell. */
export const pendingConfirm = ref<Pending | null>(null);

/** Resolves the open question; called by the dialog. */
export function answerConfirm(confirmed: boolean): void {
  pendingConfirm.value?.resolve(confirmed);
  pendingConfirm.value = null;
}

/**
 * Promise-based confirmation: `if (await confirm({ title: translatedTitle, danger: true })) …`.
 * Asking again while a question is open cancels the first one.
 */
export function useConfirm() {
  return {
    confirm(options: ConfirmOptions): Promise<boolean> {
      pendingConfirm.value?.resolve(false);
      return new Promise((resolve) => {
        pendingConfirm.value = { ...options, resolve };
      });
    },
  };
}
