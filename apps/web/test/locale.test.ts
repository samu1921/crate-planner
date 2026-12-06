import { describe, expect, it } from 'vitest';
import { initialLocale, isLocale } from '../src/lib/locale.js';

describe('initialLocale (visitor who is not signed in)', () => {
  it('prefers the stored choice over the browser language', () => {
    expect(initialLocale('en', 'de-DE')).toBe('en');
    expect(initialLocale('de', 'en-US')).toBe('de');
  });

  it('uses the browser language when it is de or en', () => {
    expect(initialLocale(null, 'en-GB')).toBe('en');
    expect(initialLocale(null, 'DE')).toBe('de');
  });

  it('falls back to German for other languages, junk and missing values', () => {
    expect(initialLocale(null, 'fr-FR')).toBe('de');
    expect(initialLocale('fr', 'fr-FR')).toBe('de');
    expect(initialLocale('', undefined)).toBe('de');
  });
});

describe('isLocale', () => {
  it('accepts exactly the supported locales', () => {
    expect(['de', 'en', 'fr', '', null, undefined].map(isLocale)).toEqual([true, true, false, false, false, false]);
  });
});
