import { DEFAULT_LOCALE, datetimeFormats, messages, numberFormats, type Locale } from '@crate-planner/i18n';
import { createI18n } from 'vue-i18n';
import { initialLocale, readStoredLocale, storeLocale } from './lib/locale.js';

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale(readStoredLocale(), typeof navigator === 'undefined' ? undefined : navigator.language),
  fallbackLocale: DEFAULT_LOCALE,
  messages,
  numberFormats,
  datetimeFormats,
});

/** Applies a locale to the page and remembers it for the next visit (also used on the login page). */
export function setLocale(locale: Locale): void {
  i18n.global.locale.value = locale;
  document.documentElement.lang = locale;
  storeLocale(locale);
}

document.documentElement.lang = i18n.global.locale.value;
