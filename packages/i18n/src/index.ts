/**
 * Shared de/en catalogs. Every namespace is imported statically, so the same module works in Node (tsx, tsup) and
 * in Vite. Adding a namespace means adding the two JSON files and one line per locale here.
 */
import { DEFAULT_LOCALE, LOCALES, type Locale, type Translate } from '@crate-planner/domain';
import deAccount from '../locales/de/account.json' with { type: 'json' };
import deAssortment from '../locales/de/assortment.json' with { type: 'json' };
import deAuth from '../locales/de/auth.json' with { type: 'json' };
import deClub from '../locales/de/club.json' with { type: 'json' };
import deCommon from '../locales/de/common.json' with { type: 'json' };
import deConnect from '../locales/de/connect.json' with { type: 'json' };
import deDashboard from '../locales/de/dashboard.json' with { type: 'json' };
import deEdition from '../locales/de/edition.json' with { type: 'json' };
import deEnums from '../locales/de/enums.json' with { type: 'json' };
import deErrors from '../locales/de/errors.json' with { type: 'json' };
import deEvents from '../locales/de/events.json' with { type: 'json' };
import deForecast from '../locales/de/forecast.json' with { type: 'json' };
import deHistory from '../locales/de/history.json' with { type: 'json' };
import deInvoice from '../locales/de/invoice.json' with { type: 'json' };
import deMcp from '../locales/de/mcp.json' with { type: 'json' };
import deNav from '../locales/de/nav.json' with { type: 'json' };
import deOrderLines from '../locales/de/orderLines.json' with { type: 'json' };
import dePdf from '../locales/de/pdf.json' with { type: 'json' };
import deUnits from '../locales/de/units.json' with { type: 'json' };
import deUsers from '../locales/de/users.json' with { type: 'json' };
import enAccount from '../locales/en/account.json' with { type: 'json' };
import enAssortment from '../locales/en/assortment.json' with { type: 'json' };
import enAuth from '../locales/en/auth.json' with { type: 'json' };
import enClub from '../locales/en/club.json' with { type: 'json' };
import enCommon from '../locales/en/common.json' with { type: 'json' };
import enConnect from '../locales/en/connect.json' with { type: 'json' };
import enDashboard from '../locales/en/dashboard.json' with { type: 'json' };
import enEdition from '../locales/en/edition.json' with { type: 'json' };
import enEnums from '../locales/en/enums.json' with { type: 'json' };
import enErrors from '../locales/en/errors.json' with { type: 'json' };
import enEvents from '../locales/en/events.json' with { type: 'json' };
import enForecast from '../locales/en/forecast.json' with { type: 'json' };
import enHistory from '../locales/en/history.json' with { type: 'json' };
import enInvoice from '../locales/en/invoice.json' with { type: 'json' };
import enMcp from '../locales/en/mcp.json' with { type: 'json' };
import enNav from '../locales/en/nav.json' with { type: 'json' };
import enOrderLines from '../locales/en/orderLines.json' with { type: 'json' };
import enPdf from '../locales/en/pdf.json' with { type: 'json' };
import enUnits from '../locales/en/units.json' with { type: 'json' };
import enUsers from '../locales/en/users.json' with { type: 'json' };
import { formatMessage, type MessageParams } from './format.js';

export { DEFAULT_LOCALE, LOCALES, type Locale, type Translate };
export { formatMessage, placeholders, pluralForms, pluralIndex, type MessageParams } from './format.js';

export const messages = {
  de: {
    common: deCommon, nav: deNav, auth: deAuth, account: deAccount, dashboard: deDashboard, edition: deEdition,
    orderLines: deOrderLines, forecast: deForecast, history: deHistory, invoice: deInvoice, assortment: deAssortment,
    events: deEvents, users: deUsers, club: deClub, connect: deConnect, pdf: dePdf, mcp: deMcp, units: deUnits,
    enums: deEnums, errors: deErrors,
  },
  en: {
    common: enCommon, nav: enNav, auth: enAuth, account: enAccount, dashboard: enDashboard, edition: enEdition,
    orderLines: enOrderLines, forecast: enForecast, history: enHistory, invoice: enInvoice, assortment: enAssortment,
    events: enEvents, users: enUsers, club: enClub, connect: enConnect, pdf: enPdf, mcp: enMcp, units: enUnits,
    enums: enEnums, errors: enErrors,
  },
};

/** The message at a dotted key, or undefined when the path does not end at a string. */
export function lookup(locale: Locale, key: string): string | undefined {
  let node: unknown = messages[locale];
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Fallback chain: the locale, then German (the default locale), then the key itself so gaps stay visible. */
export function translator(locale: Locale): Translate {
  return (key, params) => {
    const message = lookup(locale, key) ?? lookup(DEFAULT_LOCALE, key);
    return message === undefined ? key : formatMessage(message, params as MessageParams | undefined);
  };
}

// --- Number and date formats ---------------------------------------------------------------------------------------

/** Named formats for vue-i18n (`n(value, 'litres')`, `d(date, 'dateTime')`), identical for every locale. */
const numberFormat: Record<string, Intl.NumberFormatOptions> = {
  litres: { style: 'decimal', minimumFractionDigits: 1, maximumFractionDigits: 1 },
  currency: { style: 'currency', currency: 'EUR' },
  integer: { style: 'decimal', maximumFractionDigits: 0 },
  percent: { style: 'percent', maximumFractionDigits: 0 },
};
const datetimeFormat: Record<string, Intl.DateTimeFormatOptions> = {
  date: { year: 'numeric', month: '2-digit', day: '2-digit' },
  dateLong: { weekday: 'short', year: 'numeric', month: 'long', day: 'numeric' },
  time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  dateTime: { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
};

export const numberFormats = { de: numberFormat, en: numberFormat };
export const datetimeFormats = { de: datetimeFormat, en: datetimeFormat };

/** "36,1 l" / "36.1 l": volumes are stored as millilitres and shown with one decimal. */
export function formatLitres(ml: number, locale: Locale): string {
  return `${new Intl.NumberFormat(locale, numberFormat.litres).format(ml / 1000)} l`;
}

export function formatCurrency(cents: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, numberFormat.currency).format(cents / 100);
}

/** A calendar date (`YYYY-MM-DD`) without any time zone shift. */
export function formatDate(isoDate: string, locale: Locale): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { ...datetimeFormat.date, timeZone: 'UTC' }).format(new Date(Date.UTC(year!, month! - 1, day!)));
}

/** A moment in time as local date and time of the given IANA zone (the club's). */
export function formatDateTime(date: Date, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, { ...datetimeFormat.dateTime, timeZone }).format(date);
}
