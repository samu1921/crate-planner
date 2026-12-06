import { describe, expect, it } from 'vitest';
import { nextOrderNumber, packageLabel } from '../src/format.js';

describe('packageLabel', () => {
  it('writes crates as "units × litres" with the locale decimal separator', () => {
    expect(packageLabel({ volumeMl: 500, unitsPerPackage: 20 }, 'de')).toBe('20 × 0,5 l');
    expect(packageLabel({ volumeMl: 500, unitsPerPackage: 20 }, 'en')).toBe('20 × 0.5 l');
  });

  it('keeps two decimals for 0.33 and 0.25 and one for whole litres', () => {
    expect(packageLabel({ volumeMl: 330, unitsPerPackage: 24 }, 'de')).toBe('24 × 0,33 l');
    expect(packageLabel({ volumeMl: 250, unitsPerPackage: 24 }, 'en')).toBe('24 × 0.25 l');
    expect(packageLabel({ volumeMl: 1000, unitsPerPackage: 12 }, 'de')).toBe('12 × 1,0 l');
  });

  it('shows only the bottle size for articles sold by the bottle', () => {
    expect(packageLabel({ volumeMl: 1000, unitsPerPackage: 1 }, 'de')).toBe('1,0 l');
    expect(packageLabel({ volumeMl: 750, unitsPerPackage: 1 }, 'en')).toBe('0.75 l');
  });
});

describe('nextOrderNumber', () => {
  it('builds prefix and order date', () => {
    expect(nextOrderNumber('AB', '2026-11-01', [])).toBe('AB-20261101');
  });

  it('appends -2, -3 … while the number is taken', () => {
    expect(nextOrderNumber('AB', '2026-11-01', ['AB-20261101'])).toBe('AB-20261101-2');
    expect(nextOrderNumber('AB', '2026-11-01', ['AB-20261101', 'AB-20261101-2'])).toBe('AB-20261101-3');
  });

  it('ignores numbers of other days and finds a free gap', () => {
    expect(nextOrderNumber('AB', '2026-11-01', ['AB-20261102', 'AB-20261101-2'])).toBe('AB-20261101');
    expect(nextOrderNumber('AB', '2026-11-01', ['AB-20261101', 'AB-20261101-3'])).toBe('AB-20261101-2');
  });

  it('rejects a malformed date', () => {
    expect(() => nextOrderNumber('AB', '01.11.2026', [])).toThrow();
  });
});
