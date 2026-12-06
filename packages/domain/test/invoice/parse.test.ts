import { describe, expect, it } from 'vitest';
import { isDepositLine, normalizeArticleName, parsePackageHint, toCents } from '../../src/index.js';

describe('parsePackageHint', () => {
  it.each([
    ['20 x 0,50 l', 20, 500, null],
    ['20x0,50l', 20, 500, null],
    ['24 × 0,33 Ltr', 24, 330, null],
    ['12x1,0', 12, 1000, null],
    ['12 X 1.0 L', 12, 1000, null],
    ['  20  x  0,5  l ', 20, 500, null],
    ['24 x 330 ml', 24, 330, null],
    ['Pet 12 x 1,00 l', 12, 1000, 'pet'],
    ['12 x 0,5 l PET', 12, 500, 'pet'],
    ['Glas 20 x 0,50 l', 20, 500, 'glass'],
    ['Dose 24 x 0,33 l', 24, 330, 'can'],
    ['Can 24 x 0,33 l', 24, 330, 'can'],
  ])('reads %j as a package', (text, units, ml, container) => {
    expect(parsePackageHint(text)).toEqual({ kind: 'package', unitsPerPackage: units, volumeMl: ml, container });
  });

  it.each([
    ['0,50 l', 500, null],
    ['0,33l', 330, null],
    ['0.5 L', 500, null],
    ['330 ml', 330, null],
    ['1,00 l', 1000, null],
    ['Glas 0,5 l', 500, 'glass'],
    ['Pet 1,5 l', 1500, 'pet'],
  ])('reads %j as a single bottle', (text, ml, container) => {
    expect(parsePackageHint(text)).toEqual({ kind: 'single', unitsPerPackage: null, volumeMl: ml, container });
  });

  it.each(['', '   ', 'Kasten', 'Kaiser Export', '20 Stk'])('returns unknown for %j', (text) => {
    expect(parsePackageHint(text)).toEqual({ kind: 'unknown', unitsPerPackage: null, volumeMl: null, container: null });
  });

  it('finds the hint inside a description', () => {
    expect(parsePackageHint('Kaiser Export 20 x 0,50 l Kasten')).toMatchObject({ kind: 'package', unitsPerPackage: 20, volumeMl: 500 });
  });

  it('does not take a pet or can word from inside another word', () => {
    expect(parsePackageHint('Carpet 0,5 l').container).toBeNull();
    expect(parsePackageHint('Canada Dry 0,33 l').container).toBeNull();
  });
});

describe('toCents', () => {
  it.each([
    [0, 0],
    [12.34, 1234],
    [1.005, 101],
    [0.1 + 0.2, 30],
    [19.99, 1999],
    [0.285, 29],
    [0.284, 28],
    [1.0, 100],
    [232.38, 23238],
    [1e6 + 0.07, 100000007],
  ])('%s → %i cents', (amount, cents) => {
    expect(toCents(amount)).toBe(cents);
  });

  it('is symmetric for negatives and never returns -0', () => {
    expect(toCents(-1.005)).toBe(-101);
    expect(toCents(-0.1 - 0.2)).toBe(-30);
    expect(toCents(-0.001)).toBe(0);
    expect(Object.is(toCents(-0.001), 0)).toBe(true);
  });

  it('rejects non-finite amounts', () => {
    expect(() => toCents(Number.NaN)).toThrow();
    expect(() => toCents(Infinity)).toThrow();
  });
});

describe('isDepositLine', () => {
  it.each(['Pfand', 'PFAND Kasten', 'Kastenpfand', 'Kasten-Pfand 20er', 'Flaschenpfand 0,08', 'Leergut', 'Leergutrücknahme', 'Deposit', 'deposit crate', 'Pfand Glas 0,5 l'])(
    '%j is a deposit line',
    (description) => {
      expect(isDepositLine({ description })).toBe(true);
    },
  );

  it.each(['Kaiser Export', 'Coca-Cola Zero', 'Weinfass 1,00 l', 'Panda Cola'])(
    '%j is not a deposit line',
    (description) => {
      expect(isDepositLine({ description })).toBe(false);
    },
  );
});

describe('normalizeArticleName', () => {
  it.each([
    ['Kaiser Export', 'kaiser export'],
    ['  Kaiser   Export  ', 'kaiser export'],
    ['Weißherbst Nordheim', 'weissherbst nordheim'],
    ['Müller-Thurgau Spätlese', 'mueller thurgau spaetlese'],
    ['Coca-Cola Zero 0,33 l', 'coca cola zero'],
    ['Coca-Cola Zero 0,33', 'coca cola zero'],
    ['Kaiser Export 20 x 0,50 l', 'kaiser export'],
    ['Krumbach Classic Pet 12×1,0', 'krumbach classic pet'],
    ['Orangensaft 1,0 l', 'orangensaft'],
    ['Willy Schwarzriesl.Samtrot · Nordheim', 'willy schwarzriesl samtrot nordheim'],
    ['Stettener Heuchelberg Riesling (Gefako)', 'stettener heuchelberg riesling gefako'],
    ['Rosé', 'rose'],
  ])('%j → %j', (input, expected) => {
    expect(normalizeArticleName(input)).toBe(expected);
  });

  it('is idempotent', () => {
    const once = normalizeArticleName('Willy Schwarzriesl.Samtrot · Nordheim 1,00 l');
    expect(normalizeArticleName(once)).toBe(once);
  });

  it('keeps integers that are part of a name', () => {
    expect(normalizeArticleName('Pils 7')).toBe('pils 7');
  });
});
