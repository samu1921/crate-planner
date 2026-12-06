import { and, eq, gt } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { articles, assets, categories, clubs, editions, events, orderLines, suppliers, varieties } from '../db/schema.js';
import { notFound } from '../errors.js';
import type { OrderPdfModel, PdfLogo } from './model.js';

const LOGO_EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

const blank = (value: string | null | undefined) => (value && value.trim() ? value.trim() : null);

/** The edition as the PDF shows it. Scoped to the club: an id from another club is a plain 404. */
export async function loadOrderPdf(db: Db, clubId: string, editionId: string): Promise<{ model: OrderPdfModel; logo: PdfLogo | null }> {
  // A malformed id would make PostgreSQL throw; to the caller it is simply not found.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(editionId)) throw notFound('edition');

  const [row] = await db
    .select({ edition: editions, event: events, supplier: suppliers, club: clubs })
    .from(editions)
    .innerJoin(events, eq(events.id, editions.eventId))
    .innerJoin(suppliers, eq(suppliers.id, editions.supplierId))
    .innerJoin(clubs, eq(clubs.id, editions.clubId))
    .where(and(eq(editions.id, editionId), eq(editions.clubId, clubId)))
    .limit(1);
  if (!row) throw notFound('edition');
  const { edition, event, supplier, club } = row;

  const lineRows = await db
    .select({ line: orderLines, article: articles, variety: varieties, category: categories })
    .from(orderLines)
    .innerJoin(articles, eq(articles.id, orderLines.articleId))
    .innerJoin(varieties, eq(varieties.id, articles.varietyId))
    .innerJoin(categories, eq(categories.id, varieties.categoryId))
    .where(and(eq(orderLines.editionId, edition.id), gt(orderLines.orderedPackages, 0)));

  let logo: PdfLogo | null = null;
  if (club.logoAssetId) {
    const [asset] = await db.select().from(assets).where(and(eq(assets.id, club.logoAssetId), eq(assets.clubId, club.id))).limit(1);
    const extension = asset && LOGO_EXTENSIONS[asset.contentType];
    if (asset && extension) logo = { fileName: `logo.${extension}`, contentType: asset.contentType, data: asset.data };
  }

  const model: OrderPdfModel = {
    club: { name: club.name, legalName: blank(club.legalName), timezone: club.timezone, standardNote: blank(club.standardNote) },
    // Edition fields win field by field: a phone number set on the edition does not hide the club's e-mail.
    orderer: {
      name: blank(edition.ordererName) ?? blank(club.ordererName),
      phone: blank(edition.ordererPhone) ?? blank(club.ordererPhone),
      email: blank(edition.ordererEmail) ?? blank(club.ordererEmail),
    },
    orderNumber: blank(edition.orderNumber),
    orderDate: edition.orderDate,
    supplier: { name: supplier.name, contactPerson: blank(supplier.contactPerson), phone: blank(supplier.phone) },
    event: { name: event.name, year: edition.year },
    eventDate: edition.eventDate,
    handover: edition.handover,
    handoverAt: edition.handoverAt,
    returnAt: edition.returnAt,
    location: blank(edition.location),
    invoiceRecipient: blank(edition.invoiceRecipient),
    contactName: blank(edition.contactName),
    contactPhone: blank(edition.contactPhone),
    notes: blank(edition.notes),
    lines: lineRows.map(({ line, article, variety, category }) => ({
      categoryName: category.name,
      categorySortOrder: category.sortOrder,
      varietySortOrder: variety.sortOrder,
      articleName: article.name,
      supplierArticleNo: blank(article.supplierArticleNo),
      volumeMl: article.volumeMl,
      unitsPerPackage: article.unitsPerPackage,
      packageLabel: blank(article.packageLabel),
      packages: line.orderedPackages,
    })),
  };
  return { model, logo };
}
