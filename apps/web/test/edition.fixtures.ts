import { flushPromises, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import type { Mock } from 'vitest';
import type { Article, Category, EditionDetail, OrderLine, Supplier, Variety } from '../src/lib/api/types.js';
import { jsonResponse, stubFetch } from './helpers.js';

/** A small assortment: two categories, three varieties, articles of two suppliers. */
export const categories: Category[] = [
  { id: 'c1', name: 'Bier', bufferPercent: 25, sortOrder: 0 },
  { id: 'c2', name: 'Wein', bufferPercent: 25, sortOrder: 1 },
];
const variety = (id: string, name: string, categoryId: string, category: string, sortOrder: number): Variety => ({
  id, name, category, categoryId, substitute: null, substituteVarietyId: null, substituteFactor: 1, active: true, sortOrder,
});
export const varieties: Variety[] = [variety('v1', 'Export', 'c1', 'Bier', 0), variety('v2', 'Pils', 'c1', 'Bier', 1), variety('v3', 'Wein rot', 'c2', 'Wein', 0)];
const article = (id: string, name: string, varietyId: string, varietyName: string, volumeMl: number, unitsPerPackage: number, supplierId = 's1', active = true): Article => ({
  id, name, supplier: supplierId === 's1' ? 'Getränke Muster' : 'Anderer', supplierId, variety: varietyName, varietyId, supplierArticleNo: null, volumeMl, unitsPerPackage,
  packageLabel: unitsPerPackage === 1 ? `${volumeMl / 1000} l` : `${unitsPerPackage} × ${volumeMl / 1000} l`, customPackageLabel: null, active,
});
export const articles: Article[] = [
  article('a1', 'Kaiser Export', 'v1', 'Export', 500, 20),
  article('a2', 'Kaiser Kellerpils', 'v2', 'Pils', 330, 20),
  article('a3', 'Willy Samtrot', 'v3', 'Wein rot', 1000, 1),
  article('a4', 'Glorietta Pils', 'v2', 'Pils', 500, 20),
  article('a5', 'Fremdbier', 'v2', 'Pils', 500, 20, 's2'),
  article('a6', 'Altbier', 'v2', 'Pils', 500, 20, 's1', false),
];
export const suppliers: Supplier[] = [
  { id: 's1', name: 'Getränke Muster', contactPerson: null, phone: null, email: null, address: null },
  { id: 's2', name: 'Anderer', contactPerson: null, phone: null, email: null, address: null },
];

const line = (id: string, a: Article, v: Variety, c: Category, ordered: number, extra: Partial<OrderLine> = {}): OrderLine => ({
  orderLineId: id, article: { id: a.id, name: a.name }, supplierArticleNo: null, variety: { id: v.id, name: v.name }, category: { id: c.id, name: c.name },
  packageLabel: a.packageLabel, unitsPerPackage: a.unitsPerPackage, volumeMl: a.volumeMl, suggestedPackages: ordered, orderedPackages: ordered,
  consumedUnits: null, soldOut: false, manualOverride: false, note: null, origin: 'suggestion', explanation: null, ...extra,
});

export function edition(overrides: Partial<EditionDetail> = {}): EditionDetail {
  return {
    editionId: 'e1', eventId: 'ev1', event: 'Weihnachtsfeier', year: 2026, eventDate: '2026-12-11', status: 'draft', orderNumber: null, version: 3,
    handover: 'delivery', handoverAt: '2026-12-10T16:00', returnAt: null, location: 'Vereinsheim', invoiceRecipient: null, contactName: null, contactPhone: null,
    ordererName: null, ordererPhone: null, ordererEmail: null, headcount: null, notes: null, orderDate: null, orderAssumed: false,
    supplier: { id: 's1', name: 'Getränke Muster' },
    lines: [
      line('l1', articles[0]!, varieties[0]!, categories[0]!, 4, { explanation: 'Export 81 % of Bier' }),
      line('l2', articles[1]!, varieties[1]!, categories[0]!, 2),
      line('l3', articles[2]!, varieties[2]!, categories[1]!, 6, { suggestedPackages: null, origin: 'manual', manualOverride: true }),
    ],
    invoice: null, latestForecast: null,
    ...overrides,
  };
}

type Route = unknown | ((body: any, url: string) => unknown);

/**
 * Stubs the API: the assortment lists and club answer by default, `routes` ('METHOD /path' → body or function of the
 * parsed request body) add or replace entries. Unknown routes answer 404 `notFound`.
 */
export function stubApi(routes: Record<string, Route> = {}): Mock {
  const defaults: Record<string, Route> = {
    'GET /api/club': { club: { id: 'c', name: 'Verein', shortName: 'MV', ordererName: 'Erika Muster', ordererPhone: '0711 1', ordererEmail: 'erika@example.org', timezone: 'Europe/Berlin', logoAssetId: null, defaultLocale: 'de', orderNumberPrefix: 'AB', legalName: null, standardNote: null } },
    'GET /api/categories': { categories },
    'GET /api/varieties': { varieties },
    'GET /api/articles?includeInactive=true': { articles },
    'GET /api/suppliers': { suppliers },
  };
  const table = { ...defaults, ...routes };
  return stubFetch((url, init) => {
    const key = `${init.method ?? 'GET'} ${url}`;
    if (!(key in table)) return jsonResponse({ error: 'notFound' }, 404);
    const entry = table[key];
    return typeof entry === 'function' ? (entry as (b: unknown, u: string) => unknown)(init.body ? JSON.parse(init.body as string) : undefined, url) : entry;
  });
}

/** Parsed bodies of the requests sent to `key` ('PATCH /api/editions/e1') */
export const sent = (mock: Mock, key: string): unknown[] =>
  mock.mock.calls
    .filter(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url}` === key)
    .map(([, init]) => ((init as RequestInit | undefined)?.body ? JSON.parse((init as RequestInit).body as string) : undefined));

type Root = VueWrapper | DOMWrapper<Element>;

/** The first button or link whose text contains `text` */
export const button = (root: Root, text: string) => root.findAll('button, a').find((el) => el.text().includes(text));

/** The control behind the label that starts with `label` */
export function field(root: Root, label: string) {
  const labelEl = root.findAll('label').find((l) => l.text().replace(/\s*\*$/, '').startsWith(label));
  const id = labelEl?.attributes('for');
  return id ? root.find(`[id="${id}"]`) : undefined;
}

export const settle = async () => {
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await flushPromises();
};
