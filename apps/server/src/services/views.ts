import type { ForecastResult } from '@crate-planner/domain';
import { describeForecastLine } from '@crate-planner/domain';
import { and, asc, desc, eq, isNotNull } from 'drizzle-orm';
import type { Actor } from '../auth/context.js';
import type { Executor } from '../db/client.js';
import { editions, events, forecasts, invoices, orderLines } from '../db/schema.js';
import { notFound } from '../errors.js';
import { translator } from '../i18n.js';
import { localToUtc, utcToLocal } from '../lib/time.js';
import { labelOf, loadCatalog, loadClub, need, type Catalog } from './catalog.js';
import { validationError } from './support.js';

type EditionRow = typeof editions.$inferSelect;

export const editionSummaryOf = (edition: EditionRow, eventName: string) => ({
  editionId: edition.id,
  event: eventName,
  year: edition.year,
  eventDate: edition.eventDate,
  status: edition.status,
  orderNumber: edition.orderNumber,
  version: edition.version,
});

/** "2026-12-11T16:00" (club time, seconds allowed) or with an offset/Z → UTC instant. */
export function parseLocalDateTime(value: string, timeZone: string, path: string): Date {
  try {
    if (/(Z|[+-]\d{2}:\d{2})$/.test(value)) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) throw new RangeError('invalid');
      return date;
    }
    return localToUtc(value.slice(0, 16), timeZone);
  } catch {
    throw validationError(path, 'not a valid local date and time');
  }
}

/** Latest forecast that was applied to the edition: it explains the suggested quantities on the lines. */
async function latestAppliedForecast(db: Executor, editionId: string): Promise<ForecastResult | null> {
  const [row] = await db
    .select({ result: forecasts.result })
    .from(forecasts)
    .where(and(eq(forecasts.editionId, editionId), isNotNull(forecasts.appliedAt)))
    .orderBy(desc(forecasts.appliedAt))
    .limit(1);
  return row?.result ?? null;
}

/** The invoice's readiness for the edition view: all lines matched and no discrepancies. */
export function invoiceCanApply(row: Pick<typeof invoices.$inferSelect, 'matches' | 'validation'>): boolean {
  return row.validation.ok && row.matches.every((m) => m.status !== 'unmatched');
}

/** `get_edition` output (also the REST edition body); see TOOLS.get_edition.outputSchema. */
export async function loadEditionView(db: Executor, actor: Actor, editionId: string, catalog?: Catalog) {
  const [row] = await db
    .select({ edition: editions, eventName: events.name })
    .from(editions)
    .innerJoin(events, eq(events.id, editions.eventId))
    .where(and(eq(editions.id, editionId), eq(editions.clubId, actor.clubId)))
    .limit(1);
  if (!row) throw notFound('edition');
  const { edition } = row;
  const cat = catalog ?? (await loadCatalog(db, actor.clubId));
  const club = await loadClub(db, actor.clubId);
  const t = translator(actor.locale);

  const lines = await db.select().from(orderLines).where(eq(orderLines.editionId, edition.id)).orderBy(asc(orderLines.createdAt));
  const forecastResult = await latestAppliedForecast(db, edition.id);
  const [invoice] = await db.select().from(invoices).where(eq(invoices.editionId, edition.id)).limit(1);

  const lineViews = lines
    .map((line) => {
      const article = need(cat.articles, line.articleId, 'article');
      const variety = need(cat.varieties, article.varietyId, 'variety');
      const category = need(cat.categories, variety.categoryId, 'category');
      const label = labelOf(article, actor.locale);
      const forecastLine = line.suggestedPackages === null ? undefined : forecastResult?.lines.find((l) => l.articleId === line.articleId);
      return {
        sort: [category.sortOrder, category.name, variety.sortOrder, variety.name, article.name] as const,
        view: {
          orderLineId: line.id,
          article: { id: article.id, name: article.name },
          supplierArticleNo: article.supplierArticleNo,
          variety: { id: variety.id, name: variety.name },
          category: { id: category.id, name: category.name },
          packageLabel: label,
          unitsPerPackage: article.unitsPerPackage,
          volumeMl: article.volumeMl,
          suggestedPackages: line.suggestedPackages,
          orderedPackages: line.orderedPackages,
          consumedUnits: line.consumedUnits,
          soldOut: line.soldOut,
          manualOverride: line.manualOverride,
          note: line.note,
          origin: line.origin,
          explanation: forecastLine
            ? describeForecastLine(forecastLine, { variety: variety.name, article: article.name, packageLabel: label }, t, actor.locale)
            : null,
        },
      };
    })
    .sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1].localeCompare(b.sort[1]) || a.sort[2] - b.sort[2] || a.sort[3].localeCompare(b.sort[3]) || a.sort[4].localeCompare(b.sort[4]))
    .map((l) => l.view);

  const supplier = need(cat.suppliers, edition.supplierId, 'supplier');
  const local = (d: Date | null) => (d ? utcToLocal(d, club.timezone) : null);
  return {
    ...editionSummaryOf(edition, row.eventName),
    eventId: edition.eventId,
    handover: edition.handover,
    handoverAt: local(edition.handoverAt),
    returnAt: local(edition.returnAt),
    location: edition.location,
    invoiceRecipient: edition.invoiceRecipient,
    contactName: edition.contactName,
    contactPhone: edition.contactPhone,
    ordererName: edition.ordererName,
    ordererPhone: edition.ordererPhone,
    ordererEmail: edition.ordererEmail,
    headcount: edition.headcount,
    notes: edition.notes,
    orderDate: edition.orderDate,
    orderAssumed: edition.orderAssumed,
    supplier: { id: supplier.id, name: supplier.name },
    lines: lineViews,
    invoice: invoice ? { invoiceId: invoice.id, status: invoice.status, canApply: invoiceCanApply(invoice) } : null,
  };
}
