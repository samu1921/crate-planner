import { describe, expect, it } from 'vitest';
import { formatMessage, placeholders, pluralIndex } from '../src/format.js';

describe('formatMessage', () => {
  it('interpolates named parameters, with or without spaces inside the braces', () => {
    expect(formatMessage('Lieferung am {date} um { time }', { date: '11.12.2026', time: '16:00' })).toBe('Lieferung am 11.12.2026 um 16:00');
  });

  it('renders a missing parameter as empty text like vue-i18n', () => {
    expect(formatMessage('Hallo {name}!')).toBe('Hallo !');
  });

  it('keeps messages without placeholders untouched', () => {
    expect(formatMessage('Speichern')).toBe('Speichern');
  });

  it('selects between two plural forms: 1 is singular, 0 and many are plural', () => {
    const message = '{count} Kiste | {count} Kisten';
    expect(formatMessage(message, { count: 1 })).toBe('1 Kiste');
    expect(formatMessage(message, { count: 2 })).toBe('2 Kisten');
    expect(formatMessage(message, { count: 0 })).toBe('0 Kisten');
  });

  it('selects between three plural forms: 0, 1, many', () => {
    const message = 'keine Kiste | {count} Kiste | {count} Kisten';
    expect(formatMessage(message, { count: 0 })).toBe('keine Kiste');
    expect(formatMessage(message, { count: 1 })).toBe('1 Kiste');
    expect(formatMessage(message, { count: 7 })).toBe('7 Kisten');
  });

  it('uses the singular form when there is no count, like vue-i18n', () => {
    expect(formatMessage('{count} Kiste | {count} Kisten')).toBe(' Kiste');
  });
});

describe('pluralIndex', () => {
  it('follows the vue-i18n default rule', () => {
    expect([0, 1, 2, 5].map((n) => pluralIndex(n, 2))).toEqual([1, 0, 1, 1]);
    expect([0, 1, 2, 5].map((n) => pluralIndex(n, 3))).toEqual([0, 1, 2, 2]);
  });
});

describe('placeholders', () => {
  it('lists each name once across plural forms', () => {
    expect(placeholders('{count} von {total} | {count} Kisten, {count}').sort()).toEqual(['count', 'total']);
  });
});
