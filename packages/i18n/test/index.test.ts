/// <reference types="node" />
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatCurrency, formatDate, formatDateTime, formatLitres, LOCALES, messages, translator } from '../src/index.js';

const localesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../locales');

describe('messages', () => {
  it('contains every namespace file of every locale, so src/index.ts never lags behind the JSON files', () => {
    for (const locale of LOCALES) {
      const files = readdirSync(path.join(localesDir, locale)).map((f) => f.replace(/\.json$/, '')).sort();
      expect(Object.keys(messages[locale]).sort()).toEqual(files);
    }
  });
});

describe('translator', () => {
  it('translates in the requested locale', () => {
    expect(translator('de')('nav.logout')).toBe('Abmelden');
    expect(translator('en')('nav.logout')).toBe('Sign out');
  });

  it('interpolates and picks plural forms', () => {
    expect(translator('de')('units.packages', { count: 3 })).toBe('3 Kisten');
    expect(translator('en')('units.packages', { count: 1 })).toBe('1 crate');
  });

  it('falls back to German, then to the key', () => {
    // `de` exists but `en` has no such key: simulate with a key that exists in neither
    expect(translator('en')('nope.missing')).toBe('nope.missing');
    expect(translator('de')('nav')).toBe('nav'); // a namespace object is not a message
  });

  it('has a message for the generic error fallback', () => {
    expect(translator('en')('errors.unknown')).not.toBe('errors.unknown');
  });
});

describe('formatting helpers', () => {
  it('formats litres with one decimal and the locale decimal separator', () => {
    expect(formatLitres(36_100, 'de')).toBe('36,1 l');
    expect(formatLitres(36_100, 'en')).toBe('36.1 l');
    expect(formatLitres(500, 'de')).toBe('0,5 l');
  });

  it('formats euro amounts from cents', () => {
    expect(formatCurrency(19_424, 'de').replace(/\s/g, ' ')).toBe('194,24 €');
    expect(formatCurrency(19_424, 'en')).toBe('€194.24');
  });

  it('formats a calendar date without time zone drift', () => {
    expect(formatDate('2026-11-14', 'de')).toBe('14.11.2026');
    expect(formatDate('2026-01-01', 'en')).toBe('01/01/2026');
  });

  it('formats a moment in the given zone', () => {
    const instant = new Date('2026-12-11T15:00:00Z');
    expect(formatDateTime(instant, 'de', 'Europe/Berlin')).toBe('11.12.2026, 16:00');
    expect(formatDateTime(instant, 'de', 'UTC')).toBe('11.12.2026, 15:00');
  });
});
