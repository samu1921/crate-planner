// Small formatting helpers that must behave identically on server and web.
import type { ArticleInfo, Locale } from './types.js';

/** "0,5", "0,33", "1,0": at least one decimal so whole litres do not read like counts. */
function litres(volumeMl: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 3 }).format(volumeMl / 1000);
}

/** "20 × 0,5 l"; articles sold by the bottle (1 per package) show just the bottle size. */
export function packageLabel(article: Pick<ArticleInfo, 'volumeMl' | 'unitsPerPackage'>, locale: Locale): string {
  const size = `${litres(article.volumeMl, locale)} l`;
  return article.unitsPerPackage === 1 ? size : `${article.unitsPerPackage} × ${size}`;
}

/** `${prefix}-${YYYYMMDD}`, with "-2", "-3" … appended while the number is taken. */
export function nextOrderNumber(prefix: string, orderDate: string, taken: readonly string[]): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) throw new Error(`orderDate must be YYYY-MM-DD, got ${orderDate}`);
  const base = `${prefix}-${orderDate.replaceAll('-', '')}`;
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}
