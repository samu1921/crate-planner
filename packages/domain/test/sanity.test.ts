import { describe, expect, it } from 'vitest';
import { forecast } from '../src/forecast.js';
import { isSoldOut, toHistoryEdition } from '../src/history.js';
import type { ForecastRequest, ForecastResult, HistoryEdition, Id, TargetSelection } from '../src/types.js';
import { articleById, articles, categories, editions, varieties, WEIHNACHTSFEIER_ID } from './fixtures/club.js';

/** Settled edition as the server will build it: order lines with ground-truth consumption, automatic sold-out. */
function settled(editionId: Id): HistoryEdition {
  const fixture = editions.find((e) => e.editionId === editionId)!;
  const consumed = fixture.consumedUnits ?? {};
  for (const articleId of Object.keys(consumed)) {
    // the ground truth only covers ordered articles, otherwise the sold-out rule would have nothing to compare to
    expect(fixture.orderLines.map((l) => l.articleId)).toContain(articleId);
  }
  const lines = fixture.orderLines.map((line) => {
    const consumedUnits = consumed[line.articleId] ?? 0;
    return {
      articleId: line.articleId,
      consumedUnits,
      soldOut: isSoldOut(line.orderedPackages, articleById(line.articleId).unitsPerPackage, consumedUnits),
    };
  });
  return toHistoryEdition(fixture, lines, articles);
}

const history = [settled('ed-weihnachtsfeier-2024'), settled('ed-weihnachtsfeier-2025')];

/** One article per variety, as ordered in 2025. */
const selection2025: TargetSelection[] = editions
  .find((e) => e.editionId === 'ed-weihnachtsfeier-2025')!
  .orderLines.map((l) => ({ varietyId: articleById(l.articleId).varietyId, articleId: l.articleId }));

const baseRequest = (overrides: Partial<ForecastRequest['target']> = {}): ForecastRequest => ({
  categories,
  varieties,
  articles,
  history,
  referenceHistory: [],
  target: { headcount: null, selection: selection2025, ...overrides },
});

const packagesByVariety = (result: ForecastResult): Record<Id, number> =>
  Object.fromEntries(result.lines.map((l) => [l.varietyId, l.suggestedPackages]));

describe('sanity check against the seed data (Weihnachtsfeier 2026, phase-0.md §2)', () => {
  it('detects exactly Cola Zero 2025 and red wine 2024 as sold out', () => {
    const soldOut = history.flatMap((h) => h.observations.filter((o) => o.soldOut).map((o) => `${h.year}:${o.varietyId}`));
    expect(soldOut.sort()).toEqual(['2024:var-wein-rot', '2025:var-cola-zero']);
  });

  const result = forecast(baseRequest());

  it('orders the crates exactly as expected', () => {
    expect(result.status).toBe('ok');
    const packages = packagesByVariety(result);
    expect(packages).toMatchObject({
      'var-export': 4,
      'var-pils': 2,
      'var-apfelschorle': 2,
      'var-cola-mix': 3,
      'var-zitronenlimonade': 1,
      'var-mineralwasser': 3,
      'var-stilles-wasser': 2,
      'var-fanta': 1,
      'var-cola': 2,
      'var-cola-zero': 2,
    });
    // Cola Zero comes as 12 × 0.5 l
    expect(result.lines.find((l) => l.varietyId === 'var-cola-zero')).toMatchObject({ articleId: 'art-745', suggestedUnits: 24 });
  });

  it('orders wine within the tolerances (expected 6 / 4 / 3 bottles)', () => {
    const packages = packagesByVariety(result);
    expect(packages['var-wein-rot']).toBeGreaterThanOrEqual(5);
    expect(packages['var-wein-rot']).toBeLessThanOrEqual(7);
    expect(packages['var-wein-weiss']).toBeGreaterThanOrEqual(4);
    expect(packages['var-wein-weiss']).toBeLessThanOrEqual(6);
    expect(packages['var-wein-rose']).toBeGreaterThanOrEqual(3);
    expect(packages['var-wein-rose']).toBeLessThanOrEqual(4);
  });

  it('matches the category litres of the plan (base and target, ±0.1 l)', () => {
    const expected: Record<Id, [number, number]> = {
      'cat-bier': [36.1, 45.1],
      'cat-cola-mix': [35.4, 44.3],
      'cat-limonade-schorle': [17.4, 21.8],
      'cat-wasser-sprudelnd': [21.5, 26.9],
      'cat-wasser-still': [11.1, 13.9],
      'cat-wein': [9.4, 11.8],
    };
    for (const [categoryId, [base, target]] of Object.entries(expected)) {
      const trace = result.categories.find((c) => c.categoryId === categoryId)!;
      // the plan rounds to one decimal; allow the rounding step itself (11.75 l is "11.8")
      expect(Math.abs(trace.baseMl / 1000 - base), `${categoryId} base ${trace.baseMl}`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(trace.targetMl / 1000 - target), `${categoryId} target ${trace.targetMl}`).toBeLessThanOrEqual(0.1);
    }
  });

  it('explains where the floor and the sold-out bump applied', () => {
    const cola = result.categories.find((c) => c.categoryId === 'cat-cola-mix')!;
    expect(cola).toMatchObject({ flooredAtLatest: true, source: 'event', perHead: false, scaling: [] });
    expect(cola.years.map((y) => [y.year, y.soldOut])).toEqual([[2025, true], [2024, false]]);
    const beer = result.categories.find((c) => c.categoryId === 'cat-bier')!;
    expect(beer.flooredAtLatest).toBe(false);
  });

  it('settled history is keyed to the Weihnachtsfeier', () => {
    expect(history.every((h) => h.eventId === WEIHNACHTSFEIER_ID)).toBe(true);
  });
});

describe('scenario: "like last year but no rosé, add orange juice, about 10 % more people"', () => {
  const orangeJuice = { varietyId: 'var-orangensaft', articleId: 'art-orangensaft-1-0-l' };
  const withoutRose = selection2025.filter((s) => s.varietyId !== 'var-wein-rose');
  const run = (selection: TargetSelection[], demandFactor = 1) =>
    forecast({ ...baseRequest({ selection }), params: { demandFactor } });

  it('spreads the dropped rosé over red and white', () => {
    const result = run(withoutRose);
    const rose = result.removed.find((r) => r.varietyId === 'var-wein-rose')!;
    expect(rose.toVarietyIds).toEqual(['var-wein-rot', 'var-wein-weiss']);
    expect(rose.sharePercent).toBeGreaterThan(0);
    for (const id of ['var-wein-rot', 'var-wein-weiss']) {
      const trace = result.lines.find((l) => l.varietyId === id)!.trace!;
      expect(trace.shareSource).toBe('redistributed');
      expect(trace.receivedFrom.map((r) => r.varietyId)).toEqual(['var-wein-rose']);
    }
    const share = (id: Id) => result.lines.find((l) => l.varietyId === id)!.trace!.sharePercent;
    expect(share('var-wein-rot') + share('var-wein-weiss')).toBeCloseTo(100);
  });

  it('does not guess the juice demand: the category is unknown until packages are given', () => {
    const pending = run([...withoutRose, orangeJuice]);
    expect(pending.status).toBe('needsInput');
    expect(pending.missing).toEqual([{ kind: 'categoryDemandUnknown', categoryId: 'cat-saft', varietyIds: ['var-orangensaft'] }]);

    const answered = run([...withoutRose, { ...orangeJuice, manualPackages: 2 }]);
    expect(answered.status).toBe('ok');
    expect(answered.lines.find((l) => l.varietyId === 'var-orangensaft')).toMatchObject({ suggestedPackages: 2, trace: null });
  });

  it('raises every category by the demand factor', () => {
    const before = run(withoutRose);
    const after = run(withoutRose, 1.1);
    for (const trace of after.categories) {
      const old = before.categories.find((c) => c.categoryId === trace.categoryId)!;
      expect(trace.scaling).toEqual([{ kind: 'demandFactor', factor: 1.1 }]);
      expect(trace.targetMl).toBeCloseTo(old.targetMl * 1.1);
    }
    const crates = (r: ForecastResult) => r.lines.reduce((sum, l) => sum + l.suggestedPackages, 0);
    expect(crates(after)).toBeGreaterThanOrEqual(crates(before));
  });
});
