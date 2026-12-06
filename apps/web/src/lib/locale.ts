import { DEFAULT_LOCALE, LOCALES, type Locale } from '@crate-planner/i18n';

export const STORAGE_KEY = 'crate-planner.locale';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Locale for a visitor who is not signed in: the stored choice, then the browser language if it is one of ours,
 * else German. (Signed-in users get their own `users.locale`, see the auth store.)
 */
export function initialLocale(stored: string | null, browserLanguage: string | undefined): Locale {
  if (isLocale(stored)) return stored;
  const language = browserLanguage?.slice(0, 2).toLowerCase();
  return isLocale(language) ? language : DEFAULT_LOCALE;
}

export function readStoredLocale(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage may be blocked (private mode); fall through to detection.
    return null;
  }
}

export function storeLocale(locale: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Not persisted; the choice still applies to this page view.
  }
}
