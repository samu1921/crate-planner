import { describe, expect, it } from 'vitest';
import { buildEventHistory, isSoldOut, toHistoryEdition } from '../src/history.js';
import { articles, categories, varieties } from './fixtures/history.js';

describe('isSoldOut', () => {
  it('requires an order and consumption of everything ordered', () => {
    expect(isSoldOut(2, 10, 20)).toBe(true);
    expect(isSoldOut(2, 10, 25)).toBe(true);
    expect(isSoldOut(2, 10, 19)).toBe(false);
  });

  it('is never true for nothing ordered or consumption unknown', () => {
    expect(isSoldOut(0, 10, 0)).toBe(false);
    expect(isSoldOut(0, 10, 5)).toBe(false);
    expect(isSoldOut(2, 10, null)).toBe(false);
  });
});

describe('toHistoryEdition', () => {
  const meta = { editionId: 'e1', eventId: 'ev', year: 2025, eventDate: '2025-12-13', headcount: 80 };

  it('sums consumed millilitres per variety and keeps the edition metadata', () => {
    const result = toHistoryEdition(
      meta,
      [
        { articleId: 'a-v1', consumedUnits: 15, soldOut: false },
        { articleId: 'a-x1', consumedUnits: 3, soldOut: false },
      ],
      articles,
    );
    expect(result).toEqual({
      ...meta,
      observations: [
        { varietyId: 'v1', consumedMl: 15000, soldOut: false },
        { varietyId: 'x1', consumedMl: 3000, soldOut: false },
      ],
    });
  });

  it('combines several articles of one variety and marks it sold out if any line is', () => {
    const second = { ...articles[0]!, id: 'a-v1b', volumeMl: 500, unitsPerPackage: 20 };
    const result = toHistoryEdition(
      meta,
      [
        { articleId: 'a-v1', consumedUnits: 10, soldOut: false },
        { articleId: 'a-v1b', consumedUnits: 20, soldOut: true },
      ],
      [...articles, second],
    );
    expect(result.observations).toEqual([{ varietyId: 'v1', consumedMl: 20000, soldOut: true }]);
  });

  it('lists ordered varieties without consumption with 0 ml', () => {
    const result = toHistoryEdition(meta, [{ articleId: 'a-v2', consumedUnits: null, soldOut: false }], articles);
    expect(result.observations).toEqual([{ varietyId: 'v2', consumedMl: 0, soldOut: false }]);
  });

  it('throws on an unknown article', () => {
    expect(() => toHistoryEdition(meta, [{ articleId: 'nope', consumedUnits: 1, soldOut: false }], articles)).toThrow(/unknown article/);
  });
});

describe('buildEventHistory', () => {
  const base = { eventId: 'ev', articles, varieties, categories };
  const settled = {
    editionId: 'e2024',
    year: 2024,
    eventDate: '2024-12-14',
    status: 'settled' as const,
    headcount: null,
    orderAssumed: false,
    lines: [
      { articleId: 'a-v1', orderedPackages: 2, consumedUnits: 20, soldOut: true },
      { articleId: 'a-v2', orderedPackages: 1, consumedUnits: 4, soldOut: false },
      { articleId: 'a-x1', orderedPackages: 6, consumedUnits: 2, soldOut: false },
    ],
  };
  const draft = {
    editionId: 'e2026',
    year: 2026,
    eventDate: null,
    status: 'draft' as const,
    headcount: 90,
    orderAssumed: true,
    lines: [{ articleId: 'a-v1', orderedPackages: 3, consumedUnits: null, soldOut: false }],
  };

  it('orders editions newest first, whatever the input order', () => {
    const history = buildEventHistory({ ...base, editions: [settled, draft] });
    expect(history.editions).toEqual([
      { editionId: 'e2026', year: 2026, status: 'draft', headcount: 90, orderAssumed: true },
      { editionId: 'e2024', year: 2024, status: 'settled', headcount: null, orderAssumed: false },
    ]);
  });

  it('computes ordered and consumed per variety, with null consumption until settled', () => {
    const history = buildEventHistory({ ...base, editions: [settled, draft] });
    const beer = history.categories[0]!;
    expect(beer.categoryId).toBe('c1');
    expect(beer.varieties.map((v) => v.varietyId)).toEqual(['v1', 'v2']);
    expect(beer.varieties[0]!.cells).toEqual([
      { orderedUnits: 30, orderedMl: 30000, consumedUnits: null, consumedMl: null, soldOut: false },
      { orderedUnits: 20, orderedMl: 20000, consumedUnits: 20, consumedMl: 20000, soldOut: true },
    ]);
    // v2 was not ordered in the draft: zero cells, consumption unknown there
    expect(beer.varieties[1]!.cells[0]).toEqual({ orderedUnits: 0, orderedMl: 0, consumedUnits: null, consumedMl: null, soldOut: false });
  });

  it('sums the varieties into category totals and flags sold out if any variety was', () => {
    const history = buildEventHistory({ ...base, editions: [settled, draft] });
    expect(history.categories[0]!.totals).toEqual([
      { orderedUnits: 30, orderedMl: 30000, consumedUnits: null, consumedMl: null, soldOut: false },
      { orderedUnits: 30, orderedMl: 30000, consumedUnits: 24, consumedMl: 24000, soldOut: true },
    ]);
  });

  it('counts units, not packages, for articles sold by the bottle', () => {
    const wine = buildEventHistory({ ...base, editions: [settled] }).categories.find((c) => c.categoryId === 'c3')!;
    expect(wine.totals[0]).toMatchObject({ orderedUnits: 6, orderedMl: 6000, consumedUnits: 2 });
  });

  it('lists only categories and varieties that were ordered, in assortment order', () => {
    const history = buildEventHistory({ ...base, editions: [draft] });
    expect(history.categories.map((c) => [c.categoryId, c.varieties.map((v) => v.varietyId)])).toEqual([['c1', ['v1']]]);
  });

  it('treats missing consumption on a settled edition as 0', () => {
    const history = buildEventHistory({
      ...base,
      editions: [{ ...settled, lines: [{ articleId: 'a-v1', orderedPackages: 1, consumedUnits: null, soldOut: false }] }],
    });
    expect(history.categories[0]!.totals[0]).toMatchObject({ consumedUnits: 0, consumedMl: 0 });
  });
});
