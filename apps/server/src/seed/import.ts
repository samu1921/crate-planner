import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { articles, categories, clubs, editions, events, orderLines, suppliers, varieties } from '../db/schema.js';
import { isValidTimeZone, localToUtc } from '../lib/time.js';
import type { SeedFile } from './format.js';

export interface Counts {
  created: number;
  updated: number;
  unchanged: number;
}

export interface SeedSummary {
  club: 'created' | 'updated' | 'unchanged';
  suppliers: Counts;
  categories: Counts;
  varieties: Counts;
  articles: Counts;
  events: Counts;
  editions: Counts;
  orderLines: Counts;
  /** Invoices are imported from Phase 3 on, through the invoice service */
  invoices: { skipped: number };
}

/** The file is well-formed but does not fit together or the database (unknown reference, ambiguous club …). */
export class SeedError extends Error {}

const newCounts = (): Counts => ({ created: 0, updated: 0, unchanged: 0 });

const sameValue = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : (a ?? null) === (b ?? null));

/** The fields of `desired` that differ from `existing`; undefined entries of `desired` are "not in the file" and skipped. */
function diff<R extends object>(existing: R, desired: Partial<R>): Partial<R> | null {
  const patch: Partial<R> = {};
  for (const key of Object.keys(desired) as (keyof R)[]) {
    if (desired[key] === undefined) continue;
    if (!sameValue(existing[key], desired[key])) patch[key] = desired[key];
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Inserts, updates or leaves a row alone, and counts which. */
async function sync<R extends object>(
  counts: Counts,
  existing: R | undefined,
  desired: Partial<R>,
  insert: () => Promise<R>,
  update: (row: R, patch: Partial<R>) => Promise<R>,
): Promise<R> {
  if (!existing) {
    counts.created++;
    return insert();
  }
  const patch = diff(existing, desired);
  if (!patch) {
    counts.unchanged++;
    return existing;
  }
  counts.updated++;
  return update(existing, patch);
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => (seen.has(v) ? true : (seen.add(v), false)));
}

function need<T>(map: Map<string, T>, key: string, what: string, where: string): T {
  const found = map.get(key);
  if (!found) throw new SeedError(`${where}: unknown ${what} "${key}"`);
  return found;
}

function forbidDuplicates(what: string, keys: string[]) {
  const dup = duplicates(keys);
  if (dup.length > 0) throw new SeedError(`Duplicate ${what} in the seed file: ${[...new Set(dup)].join(', ')}`);
}

/**
 * Imports a validated seed file into one club, idempotently (see the header of `format.ts`). Fields that are in the
 * file are set; fields that are not in the file are left alone on existing rows, so values edited in the app
 * survive a second import. Everything happens in one transaction: either the whole file lands or nothing does.
 */
export async function importSeed(db: Db, file: SeedFile, opts: { clubId?: string } = {}): Promise<SeedSummary> {
  forbidDuplicates('suppliers', file.suppliers.map((s) => s.name));
  forbidDuplicates('categories', file.categories.map((c) => c.name));
  forbidDuplicates('varieties', file.varieties.map((v) => v.name));
  forbidDuplicates('events', file.events.map((e) => e.name));
  forbidDuplicates('editions', file.editions.map((e) => `${e.event} ${e.year}`));
  forbidDuplicates('articles', file.articles.map((a) => `${a.supplier}/${a.supplierArticleNo ?? a.name}`));

  return db.transaction(async (tx) => {
    const summary: SeedSummary = {
      club: 'unchanged',
      suppliers: newCounts(),
      categories: newCounts(),
      varieties: newCounts(),
      articles: newCounts(),
      events: newCounts(),
      editions: newCounts(),
      orderLines: newCounts(),
      invoices: { skipped: 0 },
    };

    // --- Club ---
    const clubFields = {
      name: file.club.name,
      shortName: file.club.shortName,
      legalName: file.club.legalName,
      ordererName: file.club.ordererName,
      ordererPhone: file.club.ordererPhone,
      ordererEmail: file.club.ordererEmail,
      orderNumberPrefix: file.club.orderNumberPrefix,
      standardNote: file.club.standardNote,
      timezone: file.club.timezone,
      defaultLocale: file.club.defaultLocale,
    };
    if (file.club.timezone && !isValidTimeZone(file.club.timezone)) throw new SeedError(`club.timezone: unknown time zone "${file.club.timezone}"`);
    const existingClubs = opts.clubId
      ? await tx.select().from(clubs).where(eq(clubs.id, opts.clubId))
      : await tx.select().from(clubs).orderBy(asc(clubs.createdAt));
    if (opts.clubId && existingClubs.length === 0) throw new SeedError(`Club ${opts.clubId} does not exist`);
    if (existingClubs.length > 1) throw new SeedError('The database has more than one club: pass the target with --club <id>');
    let club = existingClubs[0];
    if (!club) {
      [club] = await tx.insert(clubs).values({ ...stripUndefined(clubFields) } as typeof clubs.$inferInsert).returning();
      summary.club = 'created';
    } else {
      const patch = diff(club, clubFields);
      if (patch) {
        [club] = await tx.update(clubs).set(patch).where(eq(clubs.id, club.id)).returning();
        summary.club = 'updated';
      }
    }
    const clubId = club!.id;
    const timezone = club!.timezone;

    // --- Suppliers ---
    const supplierRows = new Map((await tx.select().from(suppliers).where(eq(suppliers.clubId, clubId))).map((r) => [r.name, r]));
    for (const s of file.suppliers) {
      const desired = { contactPerson: s.contactPerson, phone: s.phone, email: s.email, address: s.address };
      const row = await sync(
        summary.suppliers,
        supplierRows.get(s.name),
        desired,
        async () => (await tx.insert(suppliers).values({ clubId, name: s.name, ...stripUndefined(desired) }).returning())[0]!,
        async (r, patch) => (await tx.update(suppliers).set(patch).where(eq(suppliers.id, r.id)).returning())[0]!,
      );
      supplierRows.set(s.name, row);
    }

    // --- Categories ---
    const categoryRows = new Map((await tx.select().from(categories).where(eq(categories.clubId, clubId))).map((r) => [r.name, r]));
    for (const c of file.categories) {
      const desired = { bufferPercent: c.bufferPercent, sortOrder: c.sortOrder };
      const row = await sync(
        summary.categories,
        categoryRows.get(c.name),
        desired,
        async () => (await tx.insert(categories).values({ clubId, name: c.name, ...desired }).returning())[0]!,
        async (r, patch) => (await tx.update(categories).set(patch).where(eq(categories.id, r.id)).returning())[0]!,
      );
      categoryRows.set(c.name, row);
    }

    // --- Varieties: substitutes may point forward in the file, so they are set in a second pass ---
    const varietyRows = new Map((await tx.select().from(varieties).where(eq(varieties.clubId, clubId))).map((r) => [r.name, r]));
    const createdVarieties = new Set<string>();
    for (const [index, v] of file.varieties.entries()) {
      if (varietyRows.has(v.name)) continue;
      const category = need(categoryRows, v.category, 'category', `varieties[${index}] "${v.name}"`);
      const [row] = await tx
        .insert(varieties)
        .values({ clubId, name: v.name, categoryId: category.id, substituteFactor: v.substituteFactor, active: v.active, sortOrder: v.sortOrder })
        .returning();
      varietyRows.set(v.name, row!);
      createdVarieties.add(v.name);
      summary.varieties.created++;
    }
    for (const [index, v] of file.varieties.entries()) {
      const where = `varieties[${index}] "${v.name}"`;
      const substitute = v.substitute ? need(varietyRows, v.substitute, 'substitute variety', where) : undefined;
      const desired = {
        categoryId: need(categoryRows, v.category, 'category', where).id,
        substituteVarietyId: substitute?.id,
        substituteFactor: v.substituteFactor,
        active: v.active,
        sortOrder: v.sortOrder,
      };
      const current = varietyRows.get(v.name)!;
      const patch = diff(current, desired);
      if (patch) varietyRows.set(v.name, (await tx.update(varieties).set(patch).where(eq(varieties.id, current.id)).returning())[0]!);
      if (!createdVarieties.has(v.name)) summary.varieties[patch ? 'updated' : 'unchanged']++;
    }

    // --- Articles ---
    const articleRows = await tx.select().from(articles).where(eq(articles.clubId, clubId));
    for (const [index, a] of file.articles.entries()) {
      const supplier = need(supplierRows, a.supplier, 'supplier', `articles[${index}] "${a.name}"`);
      const variety = need(varietyRows, a.variety, 'variety', `articles[${index}] "${a.name}"`);
      const existing = articleRows.find((r) => r.supplierId === supplier.id && (a.supplierArticleNo ? r.supplierArticleNo === a.supplierArticleNo : r.name === a.name));
      const desired = {
        name: a.name,
        varietyId: variety.id,
        supplierArticleNo: a.supplierArticleNo,
        volumeMl: a.volumeMl,
        unitsPerPackage: a.unitsPerPackage,
        packageLabel: a.packageLabel,
        active: a.active,
      };
      const row = await sync(
        summary.articles,
        existing,
        desired,
        async () => (await tx.insert(articles).values({ clubId, supplierId: supplier.id, ...stripUndefined(desired) } as typeof articles.$inferInsert).returning())[0]!,
        async (r, patch) => (await tx.update(articles).set(patch).where(eq(articles.id, r.id)).returning())[0]!,
      );
      if (existing) articleRows[articleRows.indexOf(existing)] = row;
      else articleRows.push(row);
    }

    // --- Events: the reference event may point forward, so it is set in a second pass ---
    const eventRows = new Map((await tx.select().from(events).where(eq(events.clubId, clubId))).map((r) => [r.name, r]));
    const createdEvents = new Set<string>();
    for (const [index, e] of file.events.entries()) {
      if (eventRows.has(e.name)) continue;
      const supplier = e.defaultSupplier ? need(supplierRows, e.defaultSupplier, 'supplier', `events[${index}] "${e.name}"`) : undefined;
      const [row] = await tx
        .insert(events)
        .values({
          clubId,
          name: e.name,
          defaultLocation: e.defaultLocation,
          defaultInvoiceRecipient: e.defaultInvoiceRecipient,
          defaultContactName: e.defaultContactName,
          defaultContactPhone: e.defaultContactPhone,
          defaultHandover: e.defaultHandover,
          defaultSupplierId: supplier?.id,
        })
        .returning();
      eventRows.set(e.name, row!);
      createdEvents.add(e.name);
      summary.events.created++;
    }
    for (const [index, e] of file.events.entries()) {
      const where = `events[${index}] "${e.name}"`;
      const desired = {
        defaultLocation: e.defaultLocation,
        defaultInvoiceRecipient: e.defaultInvoiceRecipient,
        defaultContactName: e.defaultContactName,
        defaultContactPhone: e.defaultContactPhone,
        defaultHandover: e.defaultHandover,
        defaultSupplierId: e.defaultSupplier ? need(supplierRows, e.defaultSupplier, 'supplier', where).id : undefined,
        referenceEventId: e.referenceEvent ? need(eventRows, e.referenceEvent, 'reference event', where).id : undefined,
      };
      const current = eventRows.get(e.name)!;
      const patch = diff(current, desired);
      if (patch) eventRows.set(e.name, (await tx.update(events).set(patch).where(eq(events.id, current.id)).returning())[0]!);
      if (!createdEvents.has(e.name)) summary.events[patch ? 'updated' : 'unchanged']++;
    }

    // --- Editions and their order lines ---
    for (const [index, e] of file.editions.entries()) {
      const where = `editions[${index}] "${e.event} ${e.year}"`;
      const event = need(eventRows, e.event, 'event', where);
      const supplier = need(supplierRows, e.supplier, 'supplier', where);
      const desired = {
        supplierId: supplier.id,
        eventDate: e.eventDate,
        handover: e.handover,
        handoverAt: e.handoverAt ? localToUtc(e.handoverAt, timezone) : undefined,
        returnAt: e.returnAt ? localToUtc(e.returnAt, timezone) : undefined,
        location: e.location,
        invoiceRecipient: e.invoiceRecipient,
        contactName: e.contactName,
        contactPhone: e.contactPhone,
        headcount: e.headcount,
        notes: e.notes,
        status: e.status,
        orderNumber: e.orderNumber,
        orderDate: e.orderDate,
        orderAssumed: e.orderAssumed,
      };
      const [existing] = await tx.select().from(editions).where(and(eq(editions.eventId, event.id), eq(editions.year, e.year)));
      const edition = await sync(
        summary.editions,
        existing,
        desired,
        async () =>
          (
            await tx
              .insert(editions)
              .values({ clubId, eventId: event.id, year: e.year, ...stripUndefined(desired), handover: e.handover ?? event.defaultHandover } as typeof editions.$inferInsert)
              .returning()
          )[0]!,
        // The version moves on so a browser tab holding the old state gets a conflict instead of overwriting
        async (r, patch) => (await tx.update(editions).set({ ...patch, version: r.version + 1 }).where(eq(editions.id, r.id)).returning())[0]!,
      );

      const lineRows = existing ? await tx.select().from(orderLines).where(eq(orderLines.editionId, edition.id)) : [];
      const supplierArticles = articleRows.filter((a) => a.supplierId === supplier.id);
      const seenArticles = new Set<string>();
      for (const [lineIndex, line] of e.lines.entries()) {
        const lineWhere = `${where} lines[${lineIndex}]`;
        const matches =
          supplierArticles.filter((a) => a.supplierArticleNo === line.article).length > 0
            ? supplierArticles.filter((a) => a.supplierArticleNo === line.article)
            : supplierArticles.filter((a) => a.name === line.article);
        if (matches.length === 0) throw new SeedError(`${lineWhere}: unknown article "${line.article}" of supplier "${e.supplier}"`);
        if (matches.length > 1) throw new SeedError(`${lineWhere}: article "${line.article}" is ambiguous, use its article number`);
        const article = matches[0]!;
        if (seenArticles.has(article.id)) throw new SeedError(`${lineWhere}: article "${line.article}" is listed twice`);
        seenArticles.add(article.id);
        await sync(
          summary.orderLines,
          lineRows.find((l) => l.articleId === article.id),
          { orderedPackages: line.packages, origin: line.origin, note: line.note },
          async () =>
            (
              await tx
                .insert(orderLines)
                .values({ editionId: edition.id, articleId: article.id, orderedPackages: line.packages, origin: line.origin, note: line.note })
                .returning()
            )[0]!,
          async (r, patch) => (await tx.update(orderLines).set(patch).where(eq(orderLines.id, r.id)).returning())[0]!,
        );
      }
      if (e.invoice) summary.invoices.skipped++;
    }

    return summary;
  });
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}


/** The entities a summary counts, in import order. */
const ENTITY_KEYS = ['suppliers', 'categories', 'varieties', 'articles', 'events', 'editions', 'orderLines'] as const;

/** Human-readable summary for the CLI. */
export function formatSummary(summary: SeedSummary): string {
  const lines = [`club: ${summary.club}`];
  for (const key of ENTITY_KEYS) {
    const c = summary[key];
    lines.push(`${key.padEnd(11)} created ${c.created}, updated ${c.updated}, unchanged ${c.unchanged}`);
  }
  lines.push(`invoices    skipped ${summary.invoices.skipped} (imported from Phase 3 on)`);
  return lines.join('\n');
}
