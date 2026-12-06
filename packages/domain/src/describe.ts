// Renders forecast traces as readable sentences. Message texts live in the shared catalogs (`forecast.trace.*`);
// numbers are formatted here with Intl because messages never format numbers themselves.
import type { Translate } from './api.js';
import type { CategoryTrace, ForecastLine, Locale } from './types.js';

function numberFormatter(locale: Locale, options: Intl.NumberFormatOptions): (value: number) => string {
  const format = new Intl.NumberFormat(locale, options);
  return (value) => format.format(value);
}

function litresFormatter(locale: Locale, t: Translate): (ml: number) => string {
  const format = numberFormatter(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (ml) => t('units.litres', { value: format(ml / 1000) });
}

/** "Bier: 36,1 l Basis (2025/2024) → +25 % Puffer → 45,1 l" */
export function describeCategoryTrace(trace: CategoryTrace, names: { category: string }, t: Translate, locale: Locale): string {
  const litres = litresFormatter(locale, t);
  const signedPercent = numberFormatter(locale, { signDisplay: 'exceptZero', maximumFractionDigits: 1 });

  const soldOutYears = trace.years.filter((y) => y.soldOut).map((y) => y.year);
  const details = [
    trace.years.map((y) => y.year).join('/'),
    ...(trace.flooredAtLatest ? [t('forecast.trace.flooredAtLatest')] : []),
    ...(soldOutYears.length > 0 ? [t('forecast.trace.soldOut', { years: soldOutYears.join('/') })] : []),
    ...(trace.perHead ? [t('forecast.trace.perHead')] : []),
  ].join(', ');
  const parts = [
    t(trace.source === 'reference' ? 'forecast.trace.baseReference' : 'forecast.trace.base', {
      category: names.category,
      litres: litres(trace.baseMl),
      details,
    }),
  ];

  let runningMl = trace.baseMl;
  for (const step of trace.scaling) {
    runningMl *= step.factor;
    parts.push(t(`forecast.trace.${step.kind}`, { litres: litres(runningMl), percent: signedPercent((step.factor - 1) * 100) }));
  }
  parts.push(t('forecast.trace.buffer', { percent: signedPercent(trace.bufferPercent) }));
  parts.push(litres(trace.targetMl));
  return parts.join(' → ');
}

/** "Export 81 % → 36,4 l → 4 Kisten (20 × 0,5 l)" */
export function describeForecastLine(
  line: ForecastLine,
  names: { variety: string; article: string; packageLabel: string },
  t: Translate,
  locale: Locale,
): string {
  const unitsPerPackage = line.suggestedPackages > 0 ? line.suggestedUnits / line.suggestedPackages : 0;
  // Articles sold by the bottle count bottles, not "packages".
  const packages = t(unitsPerPackage === 1 ? 'units.bottles' : 'units.packages', { count: line.suggestedPackages });
  const trace = line.trace;
  if (!trace) return t('forecast.trace.manual', { variety: names.variety, packages, packageLabel: names.packageLabel });

  const litres = litresFormatter(locale, t);
  const percent = numberFormatter(locale, { maximumFractionDigits: 0 });
  const points = numberFormatter(locale, { maximumFractionDigits: 1 });
  const redistributed = trace.receivedFrom.reduce((sum, r) => sum + r.sharePercentPoints, 0);
  const share = t(`forecast.trace.share.${trace.shareSource}`, {
    variety: names.variety,
    percent: percent(trace.sharePercent),
    points: points(redistributed),
  });
  return [
    trace.scaledForAdded ? `${share} ${t('forecast.trace.scaledForAdded')}` : share,
    litres(trace.targetMl),
    t(trace.minimumApplied ? 'forecast.trace.packagesMinimum' : 'forecast.trace.packages', { packages, packageLabel: names.packageLabel }),
  ].join(' → ');
}
