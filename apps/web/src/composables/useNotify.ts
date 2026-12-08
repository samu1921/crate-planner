import { useI18n } from 'vue-i18n';
import { errorMessage } from '../lib/errors.js';
import { useToastsStore, type ToastParams } from '../stores/toasts.js';

/**
 * Toasts from screens: `notify.success('users.saved', { name })` takes an i18n key (translated when it is shown, so
 * it follows a language switch), `notify.error(error)` an API error (translated via `errors.<code>`; pass `fields`
 * to name the field of a validation error).
 */
export function useNotify() {
  const { t, te } = useI18n();
  const toasts = useToastsStore();
  return {
    success: (key: string, params?: ToastParams) => toasts.success(key, params),
    info: (key: string, params?: ToastParams) => toasts.info(key, params),
    error: (error: unknown, fields?: Record<string, string>) => toasts.failure(error, fields),
    /** The translated message of an error, for inline display */
    message: (error: unknown, fields?: Record<string, string>) => errorMessage(error, t, { has: te, ...(fields && { fields }) }),
  };
}
