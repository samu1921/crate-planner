import { eq } from 'drizzle-orm';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Db } from '../src/db/client.js';
import { articles, assets, categories, clubs, editions, events, orderLines, suppliers, varieties } from '../src/db/schema.js';
import type { PdfLine } from '../src/pdf/model.js';
import { realisticLines } from '../scripts/pdf-fixtures.js';

/** Inserts supplier, event, edition and order lines (categories, varieties and articles are created as needed). */
export async function seedEdition(
  db: Db,
  clubId: string,
  options: { lines?: PdfLine[]; edition?: Partial<typeof editions.$inferInsert>; eventName?: string; extraLines?: Array<{ line: PdfLine; orderedPackages: number }> } = {},
) {
  const [supplier] = await db.insert(suppliers).values({ clubId, name: 'Getränke Muster', contactPerson: 'Hans Muster', phone: '01234 567890' }).returning();
  const [event] = await db.insert(events).values({ clubId, name: options.eventName ?? 'Weihnachtsfeier' }).returning();
  const [edition] = await db
    .insert(editions)
    .values({
      clubId,
      eventId: event!.id,
      supplierId: supplier!.id,
      year: 2026,
      eventDate: '2026-12-12',
      handover: 'delivery',
      handoverAt: new Date('2026-12-11T15:00:00Z'),
      returnAt: new Date('2026-12-14T09:30:00Z'),
      location: 'Gemeindehalle Beispielstadt, Hauptstraße 5',
      invoiceRecipient: 'Musikverein Beispielstadt e.V., Kasse',
      contactName: 'Max Mustermann',
      contactPhone: '0170 1234567',
      notes: 'Bitte bis 17 Uhr anliefern.',
      status: 'ordered',
      orderNumber: 'AB-20261101',
      orderDate: '2026-11-01',
      ...options.edition,
    })
    .returning();

  const categoryIds = new Map<string, string>();
  const varietyIds = new Map<string, string>();
  const insertLine = async (line: PdfLine, orderedPackages: number) => {
    let categoryId = categoryIds.get(line.categoryName);
    if (!categoryId) {
      [{ id: categoryId }] = (await db.insert(categories).values({ clubId, name: line.categoryName, sortOrder: line.categorySortOrder }).returning({ id: categories.id })) as [{ id: string }];
      categoryIds.set(line.categoryName, categoryId);
    }
    const varietyKey = `${line.categoryName}/${line.varietySortOrder}/${line.articleName}`;
    let varietyId = varietyIds.get(varietyKey);
    if (!varietyId) {
      [{ id: varietyId }] = (await db.insert(varieties).values({ clubId, categoryId, name: varietyKey, sortOrder: line.varietySortOrder }).returning({ id: varieties.id })) as [{ id: string }];
      varietyIds.set(varietyKey, varietyId);
    }
    const [article] = await db
      .insert(articles)
      .values({ clubId, supplierId: supplier!.id, varietyId, name: line.articleName, supplierArticleNo: line.supplierArticleNo, volumeMl: line.volumeMl, unitsPerPackage: line.unitsPerPackage, packageLabel: line.packageLabel })
      .returning();
    await db.insert(orderLines).values({ editionId: edition!.id, articleId: article!.id, orderedPackages });
  };
  for (const line of options.lines ?? realisticLines) await insertLine(line, line.packages);
  for (const extra of options.extraLines ?? []) await insertLine(extra.line, extra.orderedPackages);
  return { edition: edition!, supplier: supplier!, event: event! };
}

export async function setClubLogo(db: Db, clubId: string, contentType: string, data: Buffer) {
  const [asset] = await db.insert(assets).values({ clubId, contentType, data }).returning();
  await db.update(clubs).set({ logoAssetId: asset!.id }).where(eq(clubs.id, clubId));
}

export interface CapturedRequest {
  path: string;
  fields: Record<string, string>;
  files: Array<{ name: string; type: string; bytes: Buffer }>;
}

export const FAKE_PDF = Buffer.from('%PDF-1.4\n% fake renderer output\n');

/** A stand-in for Gotenberg that records the multipart request it receives. */
export async function startFakeGotenberg(status = 200) {
  const requests: CapturedRequest[] = [];
  const state = { status };
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData();
    const captured: CapturedRequest = { path: req.url ?? '', fields: {}, files: [] };
    for (const [name, value] of form.entries()) {
      if (typeof value === 'string') captured.fields[name] = value;
      else captured.files.push({ name: value.name, type: value.type, bytes: Buffer.from(await value.arrayBuffer()) });
    }
    requests.push(captured);
    res.writeHead(state.status, { 'content-type': 'application/pdf' }).end(state.status === 200 ? FAKE_PDF : 'boom');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Pages of a PDF without a parser: page objects are `/Type /Page`, the page tree is `/Type /Pages`. */
export const pageCount = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
