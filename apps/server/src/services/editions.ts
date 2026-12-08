import { isSoldOut, nextOrderNumber } from '@crate-planner/domain';
import { and, asc, desc, eq, gte, isNotNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Actor } from '../auth/context.js';
import type { Executor, Tx } from '../db/client.js';
import { editions, events, invoices, orderLines } from '../db/schema.js';
import { ApiError, conflict, notFound } from '../errors.js';
import type { TOOLS } from '../mcp/contract.js';
import { writeAudit } from './audit.js';
import { utcToLocal } from '../lib/time.js';
import { loadCatalog, loadClub, need } from './catalog.js';
import { resolveEdition, resolveRef } from './refs.js';
import { assertRole, inTransaction, isUniqueViolation, todayIn, validationError } from './support.js';
import { editionSummaryOf, loadEditionView, parseLocalDateTime } from './views.js';

type Input<T extends keyof typeof TOOLS> = z.output<(typeof TOOLS)[T]['inputSchema']>;
type EditionRow = typeof editions.$inferSelect;
type EditionFacts = Partial<
  Pick<
    Input<'create_edition'>,
    | 'eventDate' | 'handover' | 'handoverAt' | 'returnAt' | 'location' | 'invoiceRecipient' | 'contactName' | 'contactPhone'
    | 'ordererName' | 'ordererPhone' | 'ordererEmail' | 'headcount' | 'notes'
  >
>;

/** Columns for the key facts that were given (`undefined` = not given, `null` = clear). */
function factColumns(facts: EditionFacts, timeZone: string): Partial<typeof editions.$inferInsert> {
  const columns: Partial<typeof editions.$inferInsert> = {};
  const plain = ['eventDate', 'handover', 'location', 'invoiceRecipient', 'contactName', 'contactPhone', 'ordererName', 'ordererPhone', 'ordererEmail', 'headcount', 'notes'] as const;
  for (const key of plain) if (facts[key] !== undefined) (columns as Record<string, unknown>)[key] = facts[key];
  for (const key of ['handoverAt', 'returnAt'] as const) {
    const value = facts[key];
    if (value !== undefined) columns[key] = value === null ? null : parseLocalDateTime(value, timeZone, key);
  }
  return columns;
}

const sameValue = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : (a ?? null) === (b ?? null));

/** Edition rows are locked for the transaction: concurrent edits (web, Claude) queue up and see the new version. */
export async function lockEdition(tx: Tx, clubId: string, editionId: string): Promise<EditionRow> {
  const [row] = await tx.select().from(editions).where(and(eq(editions.id, editionId), eq(editions.clubId, clubId))).for('update');
  if (!row) throw notFound('edition');
  return row;
}

export async function bumpVersion(tx: Tx, edition: EditionRow, extra: Partial<typeof editions.$inferInsert> = {}): Promise<EditionRow> {
  const [row] = await tx.update(editions).set({ ...extra, version: edition.version + 1 }).where(eq(editions.id, edition.id)).returning();
  return row!;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------------------------

export async function getEdition(db: Executor, actor: Actor, input: Input<'get_edition'>) {
  const edition = await resolveEdition(db, actor.clubId, input.edition);
  return loadEditionView(db, actor, edition.id);
}

export interface EditionListFilter {
  status?: EditionRow['status'] | undefined;
  eventId?: string | undefined;
  upcoming?: boolean | undefined;
}

/** REST list: summaries with event name, supplier, line count and invoice status. */
export async function listEditions(db: Executor, actor: Actor, filter: EditionListFilter = {}) {
  const club = await loadClub(db, actor.clubId);
  const rows = await db
    .select({
      edition: editions,
      eventName: events.name,
      lineCount: sql<number>`(select count(*)::int from ${orderLines} where ${orderLines.editionId} = ${editions.id})`,
      invoiceStatus: sql<'pending_review' | 'applied' | null>`(select ${invoices.status} from ${invoices} where ${invoices.editionId} = ${editions.id})`,
    })
    .from(editions)
    .innerJoin(events, eq(events.id, editions.eventId))
    .where(
      and(
        eq(editions.clubId, actor.clubId),
        filter.status ? eq(editions.status, filter.status) : undefined,
        filter.eventId ? eq(editions.eventId, filter.eventId) : undefined,
        filter.upcoming ? and(isNotNull(editions.eventDate), gte(editions.eventDate, todayIn(club.timezone))) : undefined,
      ),
    )
    .orderBy(filter.upcoming ? asc(editions.eventDate) : desc(editions.year), desc(editions.eventDate));
  return {
    editions: rows.map((r) => ({
      ...editionSummaryOf(r.edition, r.eventName),
      eventId: r.edition.eventId,
      supplierId: r.edition.supplierId,
      headcount: r.edition.headcount,
      handover: r.edition.handover,
      handoverAt: r.edition.handoverAt ? utcToLocal(r.edition.handoverAt, club.timezone) : null,
      location: r.edition.location,
      orderDate: r.edition.orderDate,
      lineCount: r.lineCount,
      invoiceStatus: r.invoiceStatus,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// create / update / delete
// ---------------------------------------------------------------------------------------------------------------

export async function createEdition(db: Executor, actor: Actor, input: Input<'create_edition'>) {
  assertRole(actor, 'editor');
  const event = await resolveRef(db, actor.clubId, 'event', input.event);
  const club = await loadClub(db, actor.clubId);

  const [duplicate] = await db.select({ id: editions.id }).from(editions).where(and(eq(editions.eventId, event.id), eq(editions.year, input.year))).limit(1);
  if (duplicate) throw conflict('editionExists', { editionId: duplicate.id });

  const [previous] = await db.select().from(editions).where(eq(editions.eventId, event.id)).orderBy(desc(editions.year)).limit(1);
  const supplierId = input.supplier ? (await resolveRef(db, actor.clubId, 'supplier', input.supplier)).id : (previous?.supplierId ?? event.defaultSupplierId);
  if (!supplierId) throw validationError('supplier', 'the event has no default supplier: give a supplier', 'invalid_type');

  // Prefill order: previous edition, then the event defaults, then the club; anything in the input wins.
  const prefilled: Partial<typeof editions.$inferInsert> = {
    location: previous?.location ?? event.defaultLocation,
    invoiceRecipient: previous?.invoiceRecipient ?? event.defaultInvoiceRecipient,
    contactName: previous?.contactName ?? event.defaultContactName,
    contactPhone: previous?.contactPhone ?? event.defaultContactPhone,
    handover: previous?.handover ?? event.defaultHandover,
    ordererName: club.ordererName,
    ordererPhone: club.ordererPhone,
    ordererEmail: club.ordererEmail,
  };
  const columns = { ...prefilled, ...factColumns(input, club.timezone) };

  try {
    const created = await inTransaction(db, async (tx) => {
      const [row] = await tx
        .insert(editions)
        .values({ ...columns, clubId: actor.clubId, eventId: event.id, supplierId, year: input.year })
        .returning();
      await writeAudit(tx, actor, 'edition.create', row!.id, { event: event.name, year: input.year });
      return row!;
    });
    return loadEditionView(db, actor, created.id);
  } catch (error) {
    // The unique index decides when two creations race.
    if (isUniqueViolation(error)) throw conflict('editionExists');
    throw error;
  }
}

export async function updateEdition(db: Executor, actor: Actor, input: Input<'update_edition'>) {
  assertRole(actor, 'editor');
  const target = await resolveEdition(db, actor.clubId, input.edition);
  const club = await loadClub(db, actor.clubId);
  const supplierId = input.supplier ? (await resolveRef(db, actor.clubId, 'supplier', input.supplier)).id : undefined;

  try {
    await inTransaction(db, async (tx) => {
      const edition = await lockEdition(tx, actor.clubId, target.id);
      if (input.expectedVersion !== undefined && input.expectedVersion !== edition.version) {
        throw new ApiError(409, 'versionConflict', { currentVersion: edition.version });
      }
      // Settled is reached through apply_invoice only and is not left again through a plain status change.
      if (input.status !== undefined && edition.status === 'settled') {
        throw new ApiError(400, 'invalidStatusTransition', { from: edition.status, to: input.status });
      }

      const columns = factColumns(input, club.timezone);
      if (supplierId !== undefined && supplierId !== edition.supplierId) {
        const lines = await tx.select({ articleId: orderLines.articleId }).from(orderLines).where(eq(orderLines.editionId, edition.id));
        const catalog = await loadCatalog(tx, actor.clubId);
        if (lines.some((l) => need(catalog.articles, l.articleId, 'article').supplierId !== supplierId)) {
          throw validationError('supplier', 'the order has lines of other suppliers: remove them first');
        }
        columns.supplierId = supplierId;
      }
      if (input.status !== undefined) columns.status = input.status;

      let orderDate = input.orderDate !== undefined ? input.orderDate : edition.orderDate;
      let orderNumber = input.orderNumber !== undefined ? input.orderNumber : edition.orderNumber;
      if (input.status === 'ordered') {
        orderDate ??= todayIn(club.timezone);
        if (orderNumber === null) {
          const taken = await tx
            .select({ orderNumber: editions.orderNumber })
            .from(editions)
            .where(and(eq(editions.clubId, actor.clubId), isNotNull(editions.orderNumber), ne(editions.id, edition.id)));
          orderNumber = nextOrderNumber(club.orderNumberPrefix, orderDate, taken.map((t) => t.orderNumber!));
        }
      }
      columns.orderDate = orderDate;
      columns.orderNumber = orderNumber;

      const changed = Object.fromEntries(Object.entries(columns).filter(([key, value]) => !sameValue(edition[key as keyof EditionRow], value)));
      if (Object.keys(changed).length === 0) return;
      await bumpVersion(tx, edition, changed);
      await writeAudit(tx, actor, 'edition.update', edition.id, { fields: Object.keys(changed), ...(input.status && { status: input.status }) });
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('nameTaken', { field: 'orderNumber' });
    throw error;
  }
  return loadEditionView(db, actor, target.id);
}

export async function deleteEdition(db: Executor, actor: Actor, ref: Input<'get_edition'>['edition']): Promise<void> {
  assertRole(actor, 'admin');
  const target = await resolveEdition(db, actor.clubId, ref);
  await inTransaction(db, async (tx) => {
    const edition = await lockEdition(tx, actor.clubId, target.id);
    if (edition.status !== 'draft') throw conflict('editionNotDraft');
    await tx.delete(editions).where(eq(editions.id, edition.id));
    await writeAudit(tx, actor, 'edition.delete', edition.id, { year: edition.year });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Order lines
// ---------------------------------------------------------------------------------------------------------------

async function assertArticleOfSupplier(tx: Executor, clubId: string, supplierId: string, articleIds: string[]) {
  const catalog = await loadCatalog(tx, clubId);
  for (const id of articleIds) {
    if (need(catalog.articles, id, 'article').supplierId !== supplierId) {
      throw validationError('lines', 'the article belongs to a different supplier than the edition');
    }
  }
}

/** `set_order_lines`: manual quantities; changed lines are flagged so a later suggestion keeps them. */
export async function setOrderLines(db: Executor, actor: Actor, input: Input<'set_order_lines'>) {
  assertRole(actor, 'editor');
  const target = await resolveEdition(db, actor.clubId, input.edition);
  const wanted = new Map<string, { packages: number; note: string | null | undefined }>();
  for (const [index, line] of input.lines.entries()) {
    const article = await resolveRef(db, actor.clubId, 'article', line.article);
    if (wanted.has(article.id)) throw validationError(`lines.${index}.article`, 'the article is listed twice');
    wanted.set(article.id, { packages: line.packages, note: line.note });
  }

  await inTransaction(db, async (tx) => {
    const edition = await lockEdition(tx, actor.clubId, target.id);
    if (edition.status === 'settled') throw conflict('editionSettled');
    await assertArticleOfSupplier(tx, actor.clubId, edition.supplierId, [...wanted.keys()]);

    const existing = await tx.select().from(orderLines).where(eq(orderLines.editionId, edition.id));
    const byArticle = new Map(existing.map((l) => [l.articleId, l]));
    const changedLines: string[] = [];

    for (const [articleId, want] of wanted) {
      const current = byArticle.get(articleId);
      if (want.packages === 0) {
        if (current) {
          await tx.delete(orderLines).where(eq(orderLines.id, current.id));
          changedLines.push(articleId);
        }
      } else if (!current) {
        await tx.insert(orderLines).values({ editionId: edition.id, articleId, orderedPackages: want.packages, manualOverride: true, origin: 'manual', note: want.note ?? null });
        changedLines.push(articleId);
      } else if (current.orderedPackages !== want.packages || (want.note !== undefined && want.note !== current.note)) {
        const quantityChanged = current.orderedPackages !== want.packages;
        await tx
          .update(orderLines)
          .set({
            orderedPackages: want.packages,
            ...(want.note !== undefined && { note: want.note }),
            ...(quantityChanged && { manualOverride: true, origin: 'manual' as const }),
          })
          .where(eq(orderLines.id, current.id));
        changedLines.push(articleId);
      }
    }
    if (input.mode === 'replace') {
      for (const line of existing) {
        if (wanted.has(line.articleId)) continue;
        await tx.delete(orderLines).where(eq(orderLines.id, line.id));
        changedLines.push(line.articleId);
      }
    }
    if (changedLines.length === 0) return;
    await bumpVersion(tx, edition);
    await writeAudit(tx, actor, 'orderLines.set', edition.id, { mode: input.mode, changedArticles: changedLines.length });
  });
  return loadEditionView(db, actor, target.id);
}

export interface OrderLinePatch {
  orderedPackages?: number | undefined;
  consumedUnits?: number | null | undefined;
  /** Setting it by hand pins the value: the invoice no longer decides */
  soldOut?: boolean | undefined;
  note?: string | null | undefined;
}

/** REST `PATCH /api/editions/:id/lines/:lineId`. A settled edition still accepts corrections of consumption, sold-out and note. */
export async function updateOrderLine(db: Executor, actor: Actor, editionId: string, lineId: string, patch: OrderLinePatch) {
  assertRole(actor, 'editor');
  const target = await resolveEdition(db, actor.clubId, { editionId });
  await inTransaction(db, async (tx) => {
    const edition = await lockEdition(tx, actor.clubId, target.id);
    const [line] = await tx.select().from(orderLines).where(and(eq(orderLines.id, lineId), eq(orderLines.editionId, edition.id))).for('update');
    if (!line) throw notFound('orderLine');
    if (patch.orderedPackages !== undefined && edition.status === 'settled') throw conflict('editionSettled');

    const catalog = await loadCatalog(tx, actor.clubId);
    const article = need(catalog.articles, line.articleId, 'article');
    const changes: Partial<typeof orderLines.$inferInsert> = {};
    if (patch.orderedPackages !== undefined && patch.orderedPackages !== line.orderedPackages) {
      changes.orderedPackages = patch.orderedPackages;
      changes.manualOverride = true;
      changes.origin = 'manual';
    }
    if (patch.consumedUnits !== undefined && patch.consumedUnits !== line.consumedUnits) changes.consumedUnits = patch.consumedUnits;
    if (patch.note !== undefined && patch.note !== line.note) changes.note = patch.note;
    if (patch.soldOut !== undefined) {
      changes.soldOutManual = true;
      if (patch.soldOut !== line.soldOut) changes.soldOut = patch.soldOut;
    } else if (!line.soldOutManual && (changes.orderedPackages !== undefined || changes.consumedUnits !== undefined)) {
      changes.soldOut = isSoldOut(changes.orderedPackages ?? line.orderedPackages, article.unitsPerPackage, changes.consumedUnits !== undefined ? changes.consumedUnits : line.consumedUnits);
    }
    const effective = Object.fromEntries(Object.entries(changes).filter(([key, value]) => !sameValue(line[key as keyof typeof line], value)));
    if (Object.keys(effective).length === 0) return;
    await tx.update(orderLines).set(effective).where(eq(orderLines.id, line.id));
    await bumpVersion(tx, edition);
    await writeAudit(tx, actor, 'orderLine.update', edition.id, { lineId, fields: Object.keys(effective) });
  });
  return loadEditionView(db, actor, target.id);
}
