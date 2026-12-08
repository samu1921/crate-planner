import { ref } from 'vue';
import { useNotify } from './useNotify.js';
import { ApiError } from '../lib/http.js';

/**
 * Keeps the last error of a form submit and splits it: codes that belong to one field (`usernameTaken` → `username`)
 * are shown under that field, everything else goes to the dialog's alert.
 * `fieldCodes` maps an error code to the field name; `labels` names validation paths for `validationField`.
 */
export function useServerError(fieldCodes: Record<string, string> = {}, labels?: () => Record<string, string>) {
  const notify = useNotify();
  const error = ref<unknown>(null);

  const field = (name: string) => (error.value instanceof ApiError && fieldCodes[error.value.code] === name ? notify.message(error.value) : undefined);
  const general = () => {
    const value = error.value;
    if (!value || (value instanceof ApiError && value.code in fieldCodes)) return undefined;
    return notify.message(value, labels?.());
  };

  return { error, field, general, clear: () => (error.value = null) };
}
