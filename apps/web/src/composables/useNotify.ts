import { useI18n } from 'vue-i18n';
import { errorMessage } from '../lib/errors.js';
import { useToastsStore } from '../stores/toasts.js';

/**
 * Toasts from screens: `notify.success(t('users.saved'))`, `notify.error(error)` (an API error is translated via
 * `errors.<code>`; pass `fields` to name the field of a validation error).
 */
export function useNotify() {
  const { t, te } = useI18n();
  const toasts = useToastsStore();
  return {
    success: (text: string) => toasts.success(text),
    info: (text: string) => toasts.info(text),
    error: (error: unknown, fields?: Record<string, string>) => toasts.error(errorMessage(error, t, { has: te, ...(fields && { fields }) })),
    /** The translated message of an error, for inline display */
    message: (error: unknown, fields?: Record<string, string>) => errorMessage(error, t, { has: te, ...(fields && { fields }) }),
  };
}
