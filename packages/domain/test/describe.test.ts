import { translator } from '@crate-planner/i18n';
import { describe, expect, it } from 'vitest';
import { describeCategoryTrace, describeForecastLine } from '../src/describe.js';
import { forecast } from '../src/forecast.js';
import { packageLabel } from '../src/format.js';
import { isSoldOut, toHistoryEdition } from '../src/history.js';
import type { CategoryTrace, ForecastLine, Locale } from '../src/types.js';
import { articleById, articles, categories, editions, varieties } from './fixtures/club.js';

const de = translator('de');
const en = translator('en');

const trace = (overrides: Partial<CategoryTrace> = {}): CategoryTrace => ({
  categoryId: 'c',
  source: 'event',
  years: [{ year: 2025, weight: 1, ml: 31000, soldOut: false }],
  weightedMeanMl: 31000,
  flooredAtLatest: false,
  perHead: false,
  baseMl: 31000,
  scaling: [],
  scaledMl: 31000,
  bufferPercent: 25,
  targetMl: 38750,
  ...overrides,
});

const lineOf = (overrides: Partial<ForecastLine> & { trace?: ForecastLine['trace'] } = {}): ForecastLine => ({
  articleId: 'a',
  varietyId: 'v',
  categoryId: 'c',
  suggestedPackages: 4,
  suggestedUnits: 80,
  trace: {
    sharePercent: 70,
    shareSource: 'history',
    receivedFrom: [],
    scaledForAdded: false,
    targetMl: 35000,
    packageMl: 10000,
    exactPackages: 3.5,
    minimumApplied: false,
  },
  ...overrides,
});

const names = (locale: Locale) => ({ variety: 'Export', article: 'Kaiser Export', packageLabel: packageLabel({ volumeMl: 500, unitsPerPackage: 20 }, locale) });

describe('sanity case sentences (Weihnachtsfeier 2026)', () => {
  const settled = (id: string) => {
    const fixture = editions.find((e) => e.editionId === id)!;
    const lines = fixture.orderLines.map((l) => {
      const consumedUnits = fixture.consumedUnits![l.articleId] ?? 0;
      return { articleId: l.articleId, consumedUnits, soldOut: isSoldOut(l.orderedPackages, articleById(l.articleId).unitsPerPackage, consumedUnits) };
    });
    return toHistoryEdition(fixture, lines, articles);
  };
  const selection = editions[1]!.orderLines.map((l) => ({ varietyId: articleById(l.articleId).varietyId, articleId: l.articleId }));
  const result = forecast({
    categories,
    varieties,
    articles,
    history: [settled('ed-weihnachtsfeier-2024'), settled('ed-weihnachtsfeier-2025')],
    referenceHistory: [],
    target: { headcount: null, selection },
  });
  const categoryTrace = (id: string) => result.categories.find((c) => c.categoryId === id)!;
  const exportLine = result.lines.find((l) => l.varietyId === 'var-export')!;

  it('describes a category in German and English', () => {
    expect(describeCategoryTrace(categoryTrace('cat-bier'), { category: 'Bier' }, de, 'de')).toBe(
      'Bier: 36,1 l Basis (2025/2024) → +25 % Puffer → 45,1 l',
    );
    expect(describeCategoryTrace(categoryTrace('cat-bier'), { category: 'Beer' }, en, 'en')).toBe(
      'Beer: 36.1 l base (2025/2024) → +25 % buffer → 45.1 l',
    );
  });

  it('mentions the floor and the sold-out year', () => {
    expect(describeCategoryTrace(categoryTrace('cat-cola-mix'), { category: 'Cola & Mix' }, de, 'de')).toBe(
      'Cola & Mix: 35,4 l Basis (2025/2024, auf den neuesten Wert angehoben, ausverkauft: 2025) → +25 % Puffer → 44,3 l',
    );
  });

  it('describes a line in German and English', () => {
    expect(describeForecastLine(exportLine, names('de'), de, 'de')).toBe('Export 81 % → 36,4 l → 4 Kisten (20 × 0,5 l)');
    expect(describeForecastLine(exportLine, names('en'), en, 'en')).toBe('Export 81 % → 36.4 l → 4 crates (20 × 0.5 l)');
  });

  it('describes a wine line in bottles', () => {
    const wine = result.lines.find((l) => l.varietyId === 'var-wein-rot')!;
    const label = packageLabel({ volumeMl: 1000, unitsPerPackage: 1 }, 'de');
    expect(describeForecastLine(wine, { variety: 'Wein rot', article: 'x', packageLabel: label }, de, 'de')).toBe(
      'Wein rot 51 % → 6,0 l → 6 Flaschen (1,0 l)',
    );
  });
});

describe('category trace steps', () => {
  it('walks through headcount scaling, demand factor and buffer with the running litres', () => {
    const t = trace({
      perHead: true,
      baseMl: 31000,
      scaling: [
        { kind: 'headcount', fromHeadcount: 100, toHeadcount: 110, factor: 1.1 },
        { kind: 'demandFactor', factor: 1.1 },
      ],
      scaledMl: 31000 * 1.1 * 1.1,
      targetMl: 31000 * 1.21 * 1.25,
    });
    expect(describeCategoryTrace(t, { category: 'Bier' }, de, 'de')).toBe(
      'Bier: 31,0 l Basis (2025, pro Kopf gerechnet) → 34,1 l (+10 % Personen) → 37,5 l (+10 % Bedarf) → +25 % Puffer → 46,9 l',
    );
    expect(describeCategoryTrace(t, { category: 'Beer' }, en, 'en')).toBe(
      'Beer: 31.0 l base (2025, calculated per head) → 34.1 l (+10 % headcount) → 37.5 l (+10 % demand) → +25 % buffer → 46.9 l',
    );
  });

  it('names the reference event and a reduction', () => {
    const t = trace({
      source: 'reference',
      scaling: [{ kind: 'referenceHeadcount', fromHeadcount: 100, toHeadcount: 80, factor: 0.8 }],
      scaledMl: 24800,
      bufferPercent: 0,
      targetMl: 24800,
    });
    expect(describeCategoryTrace(t, { category: 'Bier' }, en, 'en')).toBe(
      'Bier: 31.0 l base from the reference event (2025) → 24.8 l (-20 % headcount vs. the reference event) → 0 % buffer → 24.8 l',
    );
  });

  it('uses the locale for number formatting', () => {
    expect(describeCategoryTrace(trace({ baseMl: 1234567, scaledMl: 1234567, targetMl: 1543208.75 }), { category: 'X' }, de, 'de')).toContain('1.234,6 l');
    expect(describeCategoryTrace(trace({ baseMl: 1234567, scaledMl: 1234567, targetMl: 1543208.75 }), { category: 'X' }, en, 'en')).toContain('1,234.6 l');
  });
});

describe('line sentences', () => {
  const label = (locale: Locale) => names(locale);

  it('uses singular and plural forms', () => {
    const one = lineOf({ suggestedPackages: 1, suggestedUnits: 20 });
    expect(describeForecastLine(one, label('de'), de, 'de')).toBe('Export 70 % → 35,0 l → 1 Kiste (20 × 0,5 l)');
    expect(describeForecastLine(one, label('en'), en, 'en')).toBe('Export 70 % → 35.0 l → 1 crate (20 × 0.5 l)');
  });

  it('counts bottles for articles with one bottle per package', () => {
    const single = lineOf({ suggestedPackages: 1, suggestedUnits: 1 });
    expect(describeForecastLine(single, { variety: 'Rot', article: 'x', packageLabel: '1,0 l' }, de, 'de')).toContain('1 Flasche (1,0 l)');
    expect(describeForecastLine({ ...single, suggestedPackages: 7, suggestedUnits: 7 }, { variety: 'Red', article: 'x', packageLabel: '1.0 l' }, en, 'en')).toContain('7 bottles');
  });

  it('notes the minimum quantity', () => {
    const base = lineOf().trace!;
    const minimum = lineOf({ suggestedPackages: 1, suggestedUnits: 20, trace: { ...base, exactPackages: 0.1, minimumApplied: true } });
    expect(describeForecastLine(minimum, label('de'), de, 'de')).toBe('Export 70 % → 35,0 l → 1 Kiste (20 × 0,5 l, Mindestmenge)');
    expect(describeForecastLine(minimum, label('en'), en, 'en')).toContain('minimum quantity');
  });

  it('explains redistributed, reference, initial and scaled shares', () => {
    const base = lineOf().trace!;
    const redistributed = lineOf({ trace: { ...base, shareSource: 'redistributed', receivedFrom: [{ varietyId: 'x', sharePercentPoints: 12.34, viaSubstitute: true }] } });
    expect(describeForecastLine(redistributed, label('de'), de, 'de')).toContain('Export 70 % (inkl. 12,3 Prozentpunkte entfallener Sorten) →');
    expect(describeForecastLine(redistributed, label('en'), en, 'en')).toContain('Export 70 % (incl. 12.3 percentage points of dropped varieties) →');

    expect(describeForecastLine(lineOf({ trace: { ...base, shareSource: 'reference' } }), label('en'), en, 'en')).toContain('(share of the reference event)');
    expect(describeForecastLine(lineOf({ trace: { ...base, shareSource: 'initial' } }), label('de'), de, 'de')).toContain('(vorgegebener Anteil)');
    expect(describeForecastLine(lineOf({ trace: { ...base, scaledForAdded: true } }), label('de'), de, 'de')).toContain(
      'Export 70 % (Anteil wegen neuer Sorten gekürzt) →',
    );
  });

  it('describes a manual line without a trace', () => {
    const manual = lineOf({ suggestedPackages: 2, suggestedUnits: 12, trace: null });
    expect(describeForecastLine(manual, { variety: 'Orangensaft', article: 'x', packageLabel: '6 × 1,0 l' }, de, 'de')).toBe(
      'Orangensaft: 2 Kisten (6 × 1,0 l), manuell festgelegt',
    );
    expect(describeForecastLine(manual, { variety: 'Orange juice', article: 'x', packageLabel: '6 × 1.0 l' }, en, 'en')).toBe(
      'Orange juice: 2 crates (6 × 1.0 l), set manually',
    );
  });
});
