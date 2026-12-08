import { packageLabel as domainPackageLabel, type ArticleInfo } from '@crate-planner/domain';
import { formatCurrency, formatDate, formatDateTime, formatLitres, type Locale } from '@crate-planner/i18n';
import { useI18n } from 'vue-i18n';
import { useClubStore } from '../stores/club.js';

/**
 * Locale-aware formatting for the current UI language (reactive: call the functions inside templates/computeds).
 * Rules: volumes are millilitres, money is cents, calendar days are `YYYY-MM-DD`, local date-times
 * `YYYY-MM-DDTHH:mm` (club time, as the API sends them). Never build such strings by hand in a screen.
 */
export function useFormat() {
  const { t, locale } = useI18n();
  const club = useClubStore();
  const current = () => locale.value as Locale;

  /** "36,1 l" */
  const litres = (ml: number) => formatLitres(ml, current());
  /** Litres that already are litres (history views send `orderedLiters`) */
  const litresValue = (value: number) => formatLitres(Math.round(value * 1000), current());
  /** "18,49 €" */
  const money = (cents: number) => formatCurrency(cents, current());
  /** Decimal euros as the invoice endpoints use them */
  const euros = (value: number) => formatCurrency(Math.round(value * 100), current());
  /** "11.12.2026" from `YYYY-MM-DD` */
  const date = (iso: string) => formatDate(iso, current());
  /** "11.12.2026, 16:00" from the API's club-local `YYYY-MM-DDTHH:mm` (no time zone shift) */
  const localDateTime = (value: string) => {
    const [day = '', time = '00:00'] = value.split('T');
    const [y, mo, d] = day.split('-').map(Number);
    const [h, mi] = time.split(':').map(Number);
    return formatDateTime(new Date(Date.UTC(y!, mo! - 1, d!, h ?? 0, mi ?? 0)), current(), 'UTC');
  };
  /** An instant (`createdAt`, a `Date`) in the club's time zone, else the browser's */
  const dateTime = (value: Date | string) =>
    formatDateTime(typeof value === 'string' ? new Date(value) : value, current(), club.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  /** The calendar day of an instant in the club's time zone (else the browser's): 23:30 UTC is already tomorrow in Berlin */
  const instantDate = (value: Date | string) =>
    new Intl.DateTimeFormat(current(), { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: club.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }).format(
      typeof value === 'string' ? new Date(value) : value,
    );
  /** "1.234" */
  const integer = (value: number) => new Intl.NumberFormat(current(), { maximumFractionDigits: 0 }).format(value);
  /** "12,5 %" for a percentage given as 12.5 */
  const percent = (value: number) => new Intl.NumberFormat(current(), { style: 'percent', maximumFractionDigits: 1 }).format(value / 100);

  /** "4 Kisten"; articles sold singly (1 per package, wine) count bottles: "6 Flaschen" */
  const packages = (count: number, unitsPerPackage: number) =>
    t(unitsPerPackage === 1 ? 'units.bottles' : 'units.packages', { count: integer(count) }, count);
  /** "20 × 0,5 l" (or just "0,75 l" for single bottles) in the current language */
  const packageLabel = (article: Pick<ArticleInfo, 'volumeMl' | 'unitsPerPackage'>) => domainPackageLabel(article, current());

  return { litres, litresValue, money, euros, date, localDateTime, dateTime, instantDate, integer, percent, packages, packageLabel };
}
