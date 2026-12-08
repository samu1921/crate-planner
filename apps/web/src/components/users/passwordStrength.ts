import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';

export const MIN_PASSWORD_LENGTH = 12;
export type PasswordStrength = 'empty' | 'tooShort' | 'ok' | 'good' | 'strong';

/**
 * Rough strength for the hint under a new-password field. The server only enforces the length; this nudges towards
 * longer passwords without inventing composition rules: length counts most, mixed character kinds add a little.
 */
export function strengthOf(password: string): PasswordStrength {
  if (!password) return 'empty';
  if (password.length < MIN_PASSWORD_LENGTH) return 'tooShort';
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(password)).length;
  if (password.length >= 20 || (password.length >= 16 && kinds >= 3)) return 'strong';
  return kinds >= 3 || password.length >= 16 ? 'good' : 'ok';
}

/** Translated hint text for the field: the requirement while empty, how many characters are missing, then the rating. */
export function usePasswordHint(password: MaybeRefOrGetter<string>) {
  const { t } = useI18n();
  const strength = computed(() => strengthOf(toValue(password)));
  const hint = computed(() => {
    const value = toValue(password);
    return strength.value === 'tooShort'
      ? t('users.strength.tooShort', { missing: MIN_PASSWORD_LENGTH - value.length }, MIN_PASSWORD_LENGTH - value.length)
      : t(`users.strength.${strength.value}`, { min: MIN_PASSWORD_LENGTH });
  });
  return { strength, hint };
}
