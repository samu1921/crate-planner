import { describe, expect, it } from 'vitest';
import { forecast } from '../src/forecast.js';
import type { CategoryTrace, ForecastLine, ForecastResult } from '../src/types.js';
import { edition, request, select, withVarieties } from './fixtures/history.js';

const category = (result: ForecastResult, id: string): CategoryTrace => {
  const trace = result.categories.find((c) => c.categoryId === id);
  if (!trace) throw new Error(`no trace for ${id}`);
  return trace;
};
const line = (result: ForecastResult, varietyId: string): ForecastLine => {
  const found = result.lines.find((l) => l.varietyId === varietyId);
  if (!found) throw new Error(`no line for ${varietyId}`);
  return found;
};

describe('basis and weights', () => {
  it('weights the newest edition highest and renormalises to the editions available', () => {
    const result = forecast(
      request({ history: [edition(2024, { v1: 10000 }), edition(2025, { v1: 20000 })], params: { floorAtLatest: false } }),
    );
    const trace = category(result, 'c1');
    // 3/5 · 20 l + 2/5 · 10 l
    expect(trace.weightedMeanMl).toBeCloseTo(16000);
    expect(trace.years.map((y) => [y.year, y.weight])).toEqual([[2025, 0.6], [2024, 0.4]]);
    expect(trace.source).toBe('event');
  });

  it('sorts newest first by year, then event date, regardless of input order', () => {
    const result = forecast(
      request({
        history: [
          edition(2023, { v1: 1000 }),
          edition(2024, { v1: 2000 }, null, '2024-03-01'),
          edition(2024, { v1: 3000 }, null, '2024-11-01'),
        ],
      }),
    );
    expect(category(result, 'c1').years.map((y) => y.ml)).toEqual([3000, 2000, 1000]);
  });

  it('uses only the newest historyCount editions', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 1000 }), edition(2024, { v1: 2000 }), edition(2023, { v1: 9000 })],
        params: { historyCount: 2, floorAtLatest: false },
      }),
    );
    expect(category(result, 'c1').years.map((y) => y.year)).toEqual([2025, 2024]);
  });

  it('keeps the positional weight of an edition when a category has a gap in between', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 1000 }), edition(2024, { w1: 5000 }), edition(2023, { v1: 3000 })],
        params: { floorAtLatest: false },
      }),
    );
    const trace = category(result, 'c1');
    // 2024 has no beer: weights 3 and 1 → 0.75 / 0.25
    expect(trace.years.map((y) => [y.year, y.weight])).toEqual([[2025, 0.75], [2023, 0.25]]);
    expect(trace.weightedMeanMl).toBeCloseTo(1500);
  });

  it('truncates a longer weight list and reuses the last weight for a longer basis', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 1000 }), edition(2024, { v1: 1000 }), edition(2023, { v1: 1000 })],
        params: { weights: [2, 1], historyCount: 3 },
      }),
    );
    expect(category(result, 'c1').years.map((y) => y.weight)).toEqual([0.5, 0.25, 0.25]);
  });

  it('falls back to the reference history and says so in the trace', () => {
    const result = forecast(request({ history: [], referenceHistory: [edition(2025, { v1: 10000 })] }));
    expect(result.status).toBe('ok');
    expect(category(result, 'c1').source).toBe('reference');
  });

  it('asks for input when there is no history at all', () => {
    const result = forecast(request());
    expect(result).toMatchObject({ status: 'needsInput', lines: [], missing: [{ kind: 'noHistory' }] });
  });

  it('needs no history when every selected line is fixed by hand', () => {
    const result = forecast(request({ selection: [{ varietyId: 'v1', articleId: 'a-v1', manualPackages: 3 }] }));
    expect(result.status).toBe('ok');
    expect(result.lines).toEqual([
      { articleId: 'a-v1', varietyId: 'v1', categoryId: 'c1', suggestedPackages: 3, suggestedUnits: 30, trace: null },
    ]);
  });
});

describe('category demand', () => {
  it('floors the demand at the newest edition and flags it', () => {
    const history = [edition(2025, { v1: 30000 }), edition(2024, { v1: 10000 })];
    const floored = category(forecast(request({ history })), 'c1');
    expect(floored.weightedMeanMl).toBeCloseTo(22000);
    expect(floored.baseMl).toBe(30000);
    expect(floored.flooredAtLatest).toBe(true);

    const free = category(forecast(request({ history, params: { floorAtLatest: false } })), 'c1');
    expect(free.baseMl).toBeCloseTo(22000);
    expect(free.flooredAtLatest).toBe(false);
  });

  it('does not flag the floor when the mean is higher than the newest value', () => {
    const trace = category(forecast(request({ history: [edition(2025, { v1: 10000 }), edition(2024, { v1: 30000 })] })), 'c1');
    expect(trace.baseMl).toBeCloseTo(18000);
    expect(trace.flooredAtLatest).toBe(false);
  });

  it('raises sold-out observations by the bump, in the category total and in the trace', () => {
    const result = forecast(request({ history: [edition(2025, { v1: [10000, true], v2: 10000 })] }));
    const trace = category(result, 'c1');
    expect(trace.years).toEqual([{ year: 2025, weight: 1, ml: 22500, soldOut: true }]);
    expect(trace.baseMl).toBe(22500);

    const custom = category(forecast(request({ history: [edition(2025, { v1: [10000, true] })], params: { soldOutBumpPercent: 50 } })), 'c1');
    expect(custom.baseMl).toBe(15000);
  });

  it('does not mark years sold out when nothing was', () => {
    const trace = category(forecast(request({ history: [edition(2025, { v1: 10000 })] })), 'c1');
    expect(trace.years[0]!.soldOut).toBe(false);
  });

  it('computes per head and scales to the target headcount when every edition has one', () => {
    const result = forecast(
      request({ history: [edition(2025, { v1: 20000 }, 100), edition(2024, { v1: 15000 }, 50)], headcount: 150 }),
    );
    const trace = category(result, 'c1');
    // per head: 200 (w 0.6) and 300 (w 0.4) → mean 240 per head; the newest per-head value 200 is lower
    expect(trace.perHead).toBe(true);
    expect(trace.weightedMeanMl).toBeCloseTo(24000);
    expect(trace.baseMl).toBeCloseTo(24000);
    expect(trace.flooredAtLatest).toBe(false);
    expect(trace.scaling).toEqual([{ kind: 'headcount', fromHeadcount: 100, toHeadcount: 150, factor: 1.5 }]);
    expect(trace.scaledMl).toBeCloseTo(36000);
  });

  it('applies the floor on per-head values', () => {
    const trace = category(
      forecast(request({ history: [edition(2025, { v1: 30000 }, 100), edition(2024, { v1: 10000 }, 100)], headcount: 200 })),
      'c1',
    );
    expect(trace.flooredAtLatest).toBe(true);
    expect(trace.baseMl).toBeCloseTo(30000);
    expect(trace.scaledMl).toBeCloseTo(60000);
  });

  it('stays absolute when one used edition has no headcount or the target has none', () => {
    const mixed = category(
      forecast(request({ history: [edition(2025, { v1: 20000 }, 100), edition(2024, { v1: 15000 })], headcount: 150, params: { floorAtLatest: false } })),
      'c1',
    );
    expect(mixed.perHead).toBe(false);
    expect(mixed.scaling).toEqual([]);
    expect(mixed.baseMl).toBeCloseTo(18000);

    const noTarget = category(forecast(request({ history: [edition(2025, { v1: 20000 }, 100)] })), 'c1');
    expect(noTarget.perHead).toBe(false);
    expect(noTarget.scaling).toEqual([]);
  });

  it('scales a reference event by the headcount ratio with its own step kind', () => {
    const result = forecast(request({ referenceHistory: [edition(2025, { v1: 20000 }, 80)], headcount: 100 }));
    const trace = category(result, 'c1');
    expect(trace.source).toBe('reference');
    expect(trace.scaling).toEqual([{ kind: 'referenceHeadcount', fromHeadcount: 80, toHeadcount: 100, factor: 1.25 }]);
    expect(trace.scaledMl).toBeCloseTo(25000);
  });

  it('applies the demand factor after the headcount step, and only when it is not 1', () => {
    const history = [edition(2025, { v1: 20000 }, 100)];
    const both = category(forecast(request({ history, headcount: 150, params: { demandFactor: 1.1 } })), 'c1');
    expect(both.scaling.map((s) => s.kind)).toEqual(['headcount', 'demandFactor']);
    expect(both.scaledMl).toBeCloseTo(33000);

    expect(category(forecast(request({ history })), 'c1').scaling).toEqual([]);
  });

  it('uses the category buffer unless a per-category override is given', () => {
    const cats = [{ id: 'c1', name: 'Beer', bufferPercent: 25 }, ...request().categories.slice(1)];
    const history = [edition(2025, { v1: 20000 })];
    const byDefault = category(forecast(request({ categories: cats, history })), 'c1');
    expect([byDefault.bufferPercent, byDefault.targetMl]).toEqual([25, 25000]);

    const overridden = category(forecast(request({ categories: cats, history, params: { bufferPercentByCategory: { c1: 50 } } })), 'c1');
    expect([overridden.bufferPercent, overridden.targetMl]).toEqual([50, 30000]);
  });

  it('echoes the resolved parameters', () => {
    expect(forecast(request({ history: [edition(2025, { v1: 1 })], params: { demandFactor: 1.2 } })).params).toEqual({
      historyCount: 3,
      weights: [3, 2, 1],
      floorAtLatest: true,
      soldOutBumpPercent: 25,
      demandFactor: 1.2,
      bufferPercentByCategory: {},
    });
  });
});

describe('rounding to packages', () => {
  const single = (ml: number) => forecast(request({ history: [edition(2025, { v1: ml })] })).lines[0]!;

  it('rounds up to full packages', () => {
    expect(single(31000).suggestedPackages).toBe(4);
    expect(single(31000).suggestedUnits).toBe(40);
    expect(single(31000).trace).toMatchObject({ packageMl: 10000, exactPackages: 3.1, minimumApplied: false });
  });

  it('tolerates float noise of 1e-9 packages but not more', () => {
    expect(single(30000 + 1e-6).suggestedPackages).toBe(3);
    expect(single(30000 + 1).suggestedPackages).toBe(4);
  });

  it('orders at least one package of every selected article', () => {
    const result = forecast(request({ history: [edition(2025, { v1: 10000, v2: 0 })], selection: select('v1', 'v2') }));
    expect(line(result, 'v2')).toMatchObject({ suggestedPackages: 1 });
    expect(line(result, 'v2').trace).toMatchObject({ exactPackages: 0, minimumApplied: true });
    expect(line(result, 'v1').trace!.minimumApplied).toBe(false);
  });

  it('rounds articles with one bottle per package to bottles', () => {
    // 5 l of wine + 25 % bump for sold out = 6.25 l → 7 bottles
    const result = forecast(request({ history: [edition(2025, { x1: [5000, true] })], selection: select('x1') }));
    expect(result.lines[0]).toMatchObject({ suggestedPackages: 7, suggestedUnits: 7 });
  });

  it('works with other article sizes', () => {
    const smaller = request().articles.map((a) => (a.id === 'a-v1' ? { ...a, volumeMl: 330, unitsPerPackage: 24 } : a));
    const result = forecast(request({ articles: smaller, history: [edition(2025, { v1: 16000 })] }));
    // 16 l / 7.92 l = 2.02
    expect(result.lines[0]).toMatchObject({ suggestedPackages: 3, suggestedUnits: 72 });
  });
});

describe('variety shares', () => {
  const history = [edition(2025, { v1: 5000, v2: 3000, v3: 2000 })];
  const percent = (result: ForecastResult, id: string) => line(result, id).trace!.sharePercent;

  it('weights shares over the same editions as the category', () => {
    // 2025 (w 3/5): v1 5 of 10 l; 2024 (w 2/5): v1 1 of 5 l
    const result = forecast(
      request({ history: [edition(2025, { v1: 5000, v2: 5000 }), edition(2024, { v1: 1000, v2: 4000 })], selection: select('v1', 'v2') }),
    );
    expect(percent(result, 'v1')).toBeCloseTo(((0.6 * 5000 + 0.4 * 1000) / (0.6 * 10000 + 0.4 * 5000)) * 100);
    expect(percent(result, 'v1') + percent(result, 'v2')).toBeCloseTo(100);
    expect(line(result, 'v1').trace!.shareSource).toBe('history');
  });

  it('counts the sold-out bump in the shares', () => {
    const result = forecast(request({ history: [edition(2025, { v1: [8000, true], v2: 10000 })], selection: select('v1', 'v2') }));
    expect(percent(result, 'v1')).toBeCloseTo(50);
  });

  it('hands a removed variety to its substitute with factor 1', () => {
    const result = forecast(
      request({ history, varieties: withVarieties({ v1: { substituteVarietyId: 'v2' } }), selection: select('v2', 'v3') }),
    );
    expect(percent(result, 'v2')).toBeCloseTo(80);
    expect(percent(result, 'v3')).toBeCloseTo(20);
    expect(line(result, 'v2').trace).toMatchObject({
      shareSource: 'redistributed',
      receivedFrom: [{ varietyId: 'v1', sharePercentPoints: expect.closeTo(50), viaSubstitute: true }],
    });
    expect(line(result, 'v3').trace!.shareSource).toBe('history');
    expect(result.removed).toEqual([{ varietyId: 'v1', sharePercent: 50, toVarietyIds: ['v2'] }]);
  });

  it('drops the rest of the share when the substitute factor is below 1', () => {
    const result = forecast(
      request({ history, varieties: withVarieties({ v1: { substituteVarietyId: 'v2', substituteFactor: 0.8 } }), selection: select('v2', 'v3') }),
    );
    expect(percent(result, 'v2')).toBeCloseTo(70);
    expect(percent(result, 'v3')).toBeCloseTo(20);
    // 90 % of 10 l remain, no re-ordering for the dropped 10 %
    expect(line(result, 'v2').trace!.targetMl + line(result, 'v3').trace!.targetMl).toBeCloseTo(9000);
  });

  it('spreads proportionally over the remaining varieties without a substitute', () => {
    const result = forecast(request({ history, selection: select('v2', 'v3') }));
    expect(percent(result, 'v2')).toBeCloseTo(60);
    expect(percent(result, 'v3')).toBeCloseTo(40);
    expect(line(result, 'v2').trace!.receivedFrom).toEqual([
      { varietyId: 'v1', sharePercentPoints: expect.closeTo(30), viaSubstitute: false },
    ]);
    expect(result.removed).toEqual([{ varietyId: 'v1', sharePercent: 50, toVarietyIds: ['v2', 'v3'] }]);
  });

  it('spreads proportionally when the substitute is not part of the selection', () => {
    const result = forecast(
      request({ history, varieties: withVarieties({ v1: { substituteVarietyId: 'v4' } }), selection: select('v2', 'v3') }),
    );
    expect(percent(result, 'v2')).toBeCloseTo(60);
    expect(line(result, 'v2').trace!.receivedFrom[0]!.viaSubstitute).toBe(false);
  });

  it('keeps the litres of a category at its demand when shares are redistributed', () => {
    const result = forecast(request({ history, selection: select('v2', 'v3') }));
    expect(line(result, 'v2').trace!.targetMl + line(result, 'v3').trace!.targetMl).toBeCloseTo(10000);
  });

  it('drops the share of a removed variety when nothing in its category is left', () => {
    const result = forecast(request({ history: [edition(2025, { v1: 5000, w1: 5000 })], selection: select('w1') }));
    expect(result.removed).toEqual([{ varietyId: 'v1', sharePercent: 100, toVarietyIds: [] }]);
    expect(result.categories.map((c) => c.categoryId)).toEqual(['c2']);
  });

  it('gives an added variety the share it had in the reference event and scales the others down', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 6000, v2: 4000 })],
        referenceHistory: [edition(2025, { v1: 5000, v4: 5000 })],
        selection: select('v1', 'v2', 'v4'),
      }),
    );
    expect(percent(result, 'v4')).toBeCloseTo(50);
    expect(line(result, 'v4').trace).toMatchObject({ shareSource: 'reference', scaledForAdded: false });
    expect(percent(result, 'v1')).toBeCloseTo(30);
    expect(percent(result, 'v2')).toBeCloseTo(20);
    expect(line(result, 'v1').trace!.scaledForAdded).toBe(true);
  });

  it('uses the given initial share when there is no reference history for the variety', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 6000, v2: 4000 })],
        selection: [...select('v1', 'v2'), { varietyId: 'v4', articleId: 'a-v4', initialSharePercent: 20 }],
      }),
    );
    expect(line(result, 'v4').trace).toMatchObject({ shareSource: 'initial', sharePercent: 20 });
    expect(percent(result, 'v1')).toBeCloseTo(48);
    expect(percent(result, 'v2')).toBeCloseTo(32);
    // the added variety takes its share of the unchanged category litres
    expect(line(result, 'v4').trace!.targetMl).toBeCloseTo(2000);
  });

  it('lets an explicit initial share win over the reference share', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 10000 })],
        referenceHistory: [edition(2025, { v1: 8000, v4: 2000 })],
        selection: [...select('v1'), { varietyId: 'v4', articleId: 'a-v4', initialSharePercent: 90 }],
      }),
    );
    expect(line(result, 'v4').trace).toMatchObject({ shareSource: 'initial', sharePercent: expect.closeTo(90) });
  });

  it('refuses to guess the share of an added variety', () => {
    const result = forecast(request({ history: [edition(2025, { v1: 10000 })], selection: select('v1', 'v4') }));
    expect(result.status).toBe('needsInput');
    expect(result.lines).toEqual([]);
    expect(result.missing).toEqual([{ kind: 'initialShareRequired', varietyId: 'v4', categoryId: 'c1' }]);
    // what can be computed is still reported
    expect(category(result, 'c1').baseMl).toBe(10000);
  });

  it('throws when added varieties take more than the whole category', () => {
    expect(() =>
      forecast(
        request({
          history: [edition(2025, { v1: 10000 })],
          selection: [
            ...select('v1'),
            { varietyId: 'v3', articleId: 'a-v3', initialSharePercent: 60 },
            { varietyId: 'v4', articleId: 'a-v4', initialSharePercent: 60 },
          ],
        }),
      ),
    ).toThrow(/100/);
  });

  it('does not add reference shares when the reference history is the basis itself', () => {
    const result = forecast(request({ referenceHistory: [edition(2025, { v1: 10000 })], selection: select('v1', 'v4') }));
    expect(result.missing).toEqual([{ kind: 'initialShareRequired', varietyId: 'v4', categoryId: 'c1' }]);
  });
});

describe('manual lines and unknown categories', () => {
  it('reports a category without history as unknown, listing the affected varieties', () => {
    const result = forecast(request({ history: [edition(2025, { v1: 10000 })], selection: select('v1', 'w1', 'w2') }));
    expect(result.status).toBe('needsInput');
    expect(result.missing).toEqual([{ kind: 'categoryDemandUnknown', categoryId: 'c2', varietyIds: ['w1', 'w2'] }]);
  });

  it('lists all missing inputs at once', () => {
    const result = forecast(request({ history: [edition(2025, { v1: 10000 })], selection: select('v1', 'v4', 'w1') }));
    expect(result.missing).toEqual([
      { kind: 'initialShareRequired', varietyId: 'v4', categoryId: 'c1' },
      { kind: 'categoryDemandUnknown', categoryId: 'c2', varietyIds: ['w1'] },
    ]);
  });

  it('is satisfied by manual packages, which are passed through untouched', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 10000 })],
        selection: [...select('v1'), { varietyId: 'w1', articleId: 'a-w1', manualPackages: 2 }],
      }),
    );
    expect(result.status).toBe('ok');
    expect(line(result, 'w1')).toEqual({ articleId: 'a-w1', varietyId: 'w1', categoryId: 'c2', suggestedPackages: 2, suggestedUnits: 20, trace: null });
  });

  it('does not redistribute the history share of a manual line', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 5000, v2: 5000 })],
        selection: [{ varietyId: 'v1', articleId: 'a-v1', manualPackages: 9 }, ...select('v2')],
      }),
    );
    expect(line(result, 'v1').suggestedPackages).toBe(9);
    // v2 keeps its own 50 %, nothing moves to it
    expect(line(result, 'v2').trace).toMatchObject({ sharePercent: 50, receivedFrom: [] });
    expect(result.removed).toEqual([]);
  });

  it('does not require a share for an added variety that is fixed by hand', () => {
    const result = forecast(
      request({
        history: [edition(2025, { v1: 10000 })],
        selection: [...select('v1'), { varietyId: 'v4', articleId: 'a-v4', manualPackages: 1 }],
      }),
    );
    expect(result.status).toBe('ok');
    expect(line(result, 'v1').trace).toMatchObject({ sharePercent: 100, scaledForAdded: false });
  });
});

describe('contract', () => {
  const history = [edition(2025, { v1: 10000 })];

  it('throws on unknown ids', () => {
    expect(() => forecast(request({ history, selection: [{ varietyId: 'nope', articleId: 'a-v1' }] }))).toThrow(/unknown variety/);
    expect(() => forecast(request({ history, selection: [{ varietyId: 'v1', articleId: 'nope' }] }))).toThrow(/unknown article/);
    expect(() => forecast(request({ history: [edition(2025, { ghost: 1 })] }))).toThrow(/unknown variety/);
    expect(() => forecast(request({ history, varieties: withVarieties({ v2: { substituteVarietyId: 'ghost' } }) }))).toThrow(/substitute/);
  });

  it('throws when the article does not belong to the variety or a variety is selected twice', () => {
    expect(() => forecast(request({ history, selection: [{ varietyId: 'v1', articleId: 'a-v2' }] }))).toThrow(/does not belong/);
    expect(() => forecast(request({ history, selection: select('v1', 'v1') }))).toThrow(/twice/);
  });

  it('throws on impossible parameters', () => {
    expect(() => forecast(request({ history, params: { historyCount: 0 } }))).toThrow();
    expect(() => forecast(request({ history, params: { weights: [] } }))).toThrow();
    expect(() => forecast(request({ history, params: { demandFactor: 0 } }))).toThrow();
  });

  it('returns lines in the order of the selection', () => {
    const result = forecast(request({ history: [edition(2025, { v1: 1000, v2: 1000, w1: 1000 })], selection: select('w1', 'v2', 'v1') }));
    expect(result.lines.map((l) => l.varietyId)).toEqual(['w1', 'v2', 'v1']);
  });

  it('is deterministic and does not mutate its input', () => {
    const input = request({ history: [edition(2025, { v1: 5000, v2: 5000 }), edition(2024, { v1: 4000, v2: 6000 })], selection: select('v1', 'v2') });
    const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
    const snapshot = clone(input);
    const first = forecast(input);
    expect(forecast(clone(input))).toEqual(first);
    expect(input).toEqual(snapshot);
  });
});
