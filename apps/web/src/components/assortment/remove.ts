import { useI18n } from 'vue-i18n';
import { useConfirm } from '../../composables/useConfirm.js';
import { useNotify } from '../../composables/useNotify.js';
import { ApiError } from '../../lib/http.js';
import { useToastsStore } from '../../stores/toasts.js';

export interface RemoveOptions {
  /** Already translated question and consequences */
  title: string;
  message?: string;
  /** Translated text for the toast on success */
  success: string;
  /** Translated explanation shown instead of the generic message when the server answers `inUse` */
  inUse?: string;
  action: () => Promise<unknown>;
}

/** Delete flow shared by all lists: confirm, call, toast; `inUse` (and other errors) end up as an error toast. */
export function useRemove() {
  const { t } = useI18n();
  const { confirm } = useConfirm();
  const notify = useNotify();
  const toasts = useToastsStore();

  return async function remove(options: RemoveOptions): Promise<boolean> {
    const confirmed = await confirm({ title: options.title, ...(options.message && { message: options.message }), confirmLabel: t('common.delete'), danger: true });
    if (!confirmed) return false;
    try {
      await options.action();
      notify.success(options.success);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'inUse' && options.inUse) toasts.error(options.inUse);
      else notify.error(e);
      return false;
    }
  };
}
