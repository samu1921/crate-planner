import { buildEventHistory } from '@crate-planner/domain';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { Actor } from '../auth/context.js';
import type { Executor } from '../db/client.js';
import { editions, events, orderLines } from '../db/schema.js';
import { ApiError, conflict, notFound } from '../errors.js';
import type { TOOLS } from '../mcp/contract.js';
import type { z } from 'zod';
import { writeAudit } from './audit.js';
import { articleInfos, categoryInfos, loadCatalog, need, varietyInfos } from './catalog.js';
import { findByName, resolveRef } from './refs.js';
import { patchOf } from './assortment.js';
import { assertRole, inTransaction, isForeignKeyViolation, isUniqueViolation } from './support.js';
import { editionSummaryOf } from './views.js';

type Input<T extends keyof typeof TOOLS> = z.output<(typeof TOOLS)[T]['inputSchema']>;
type Patch = Partial<Omit<Input<'upsert_event'>, 'id'>>;

type EventRow = typeof events.$inferSelect;

async function eventView(db: Executor, actor: Actor, row: EventRow) {
  const catalog = await loadCatalog(db, actor.clubId);
  const reference = row.referenceEventId ? (await db.select({ name: events.name }).from(events).where(eq(events.id, row.referenceEventId)).limit(1))[0] : undefined;
  const supplier = row.defaultSupplierId ? catalog.suppliers.get(row.defaultSupplierId) : undefined;
  return {
    id: row.id,
    name: row.name,
    referenceEvent: reference?.name ?? null,
    referenceEventId: row.referenceEventId,
    defaultSupplier: supplier?.name ?? null,
    defaultSupplierId: row.defaultSupplierId,
    defaultLocation: row.defaultLocation,
    defaultInvoiceRecipient: row.defaultInvoiceRecipient,
    defaultContactName: row.defaultContactName,
    defaultContactPhone: row.defaultContactPhone,
    defaultHandover: row.defaultHandover,
    active: row.active,
  };
}

/** `list_events`: events with their editions (newest year first). */
export async function listEvents(db: Executor, actor: Actor, input: Input<'list_events'>) {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.clubId, actor.clubId), input.includeInactive ? undefined : eq(events.active, true)))
    .orderBy(asc(events.name));
  const editionRows = rows.length
    ? await db.select().from(editions).where(inArray(editions.eventId, rows.map((r) => r.id))).orderBy(desc(editions.year))
    : [];
  const result = [];
  for (const row of rows) {
    const view = await eventView(db, actor, row);
    result.push({
      ...view,
      editions: editionRows.filter((e) => e.eventId === row.id).map((e) => editionSummaryOf(e, row.name)),
    });
  }
  return { events: result };
}

export async function getEvent(db: Executor, actor: Actor, id: string) {
  const row = await resolveRef(db, actor.clubId, 'event', id);
  const list = await db.select().from(editions).where(eq(editions.eventId, row.id)).orderBy(desc(editions.year));
  return { ...(await eventView(db, actor, row)), editions: list.map((e) => editionSummaryOf(e, row.name)) };
}

/** Event A referencing B referencing A would make "history source" endless. */
async function assertNoReferenceCycle(db: Executor, clubId: string, eventId: string | null, referenceId: string) {
  const rows = await db.select({ id: events.id, ref: events.referenceEventId }).from(events).where(eq(events.clubId, clubId));
  const next = new Map(rows.map((r) => [r.id, r.ref]));
  const seen = new Set<string>();
  for (let current: string | null | undefined = referenceId; current; current = next.get(current)) {
    if (current === eventId || seen.has(current)) throw new ApiError(400, 'referenceCycle');
    seen.add(current);
  }
}

async function eventFields(db: Executor, actor: Actor, eventId: string | null, input: Patch) {
  const fields: Partial<typeof events.$inferInsert> = {};
  if (input.name !== undefined) fields.name = input.name;
  if (input.defaultLocation !== undefined) fields.defaultLocation = input.defaultLocation;
  if (input.defaultInvoiceRecipient !== undefined) fields.defaultInvoiceRecipient = input.defaultInvoiceRecipient;
  if (input.defaultContactName !== undefined) fields.defaultContactName = input.defaultContactName;
  if (input.defaultContactPhone !== undefined) fields.defaultContactPhone = input.defaultContactPhone;
  if (input.defaultHandover !== undefined) fields.defaultHandover = input.defaultHandover;
  if (input.active !== undefined) fields.active = input.active;
  if (input.defaultSupplier !== undefined) {
    fields.defaultSupplierId = input.defaultSupplier === null ? null : (await resolveRef(db, actor.clubId, 'supplier', input.defaultSupplier)).id;
  }
  if (input.referenceEvent !== undefined) {
    if (input.referenceEvent === null) fields.referenceEventId = null;
    else {
      const reference = await resolveRef(db, actor.clubId, 'event', input.referenceEvent);
      await assertNoReferenceCycle(db, actor.clubId, eventId, reference.id);
      fields.referenceEventId = reference.id;
    }
  }
  return fields;
}

export async function createEvent(db: Executor, actor: Actor, input: Input<'upsert_event'>) {
  assertRole(actor, 'editor');
  const fields = await eventFields(db, actor, null, input);
  try {
    const row = await inTransaction(db, async (tx) => {
      const [created] = await tx.insert(events).values({ clubId: actor.clubId, name: input.name, ...fields }).returning();
      await writeAudit(tx, actor, 'event.create', created!.id, { name: created!.name });
      return created!;
    });
    return eventView(db, actor, row);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('nameTaken');
    throw error;
  }
}

async function updateEventRow(db: Executor, actor: Actor, id: string, patch: Patch) {
  const fields = await eventFields(db, actor, id, patch);
  try {
    const row = await inTransaction(db, async (tx) => {
      const [updated] = Object.keys(fields).length > 0 ? await tx.update(events).set(fields).where(eq(events.id, id)).returning() : await tx.select().from(events).where(eq(events.id, id));
      await writeAudit(tx, actor, 'event.update', id, { fields: Object.keys(fields) });
      return updated!;
    });
    return eventView(db, actor, row);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('nameTaken');
    throw error;
  }
}

export async function updateEvent(db: Executor, actor: Actor, id: string, patch: Patch) {
  assertRole(actor, 'editor');
  const current = await resolveRef(db, actor.clubId, 'event', id);
  return updateEventRow(db, actor, current.id, patch);
}

export async function upsertEvent(db: Executor, actor: Actor, input: Input<'upsert_event'>) {
  assertRole(actor, 'editor');
  const existing = input.id ? await resolveRef(db, actor.clubId, 'event', input.id) : await findByName(db, actor.clubId, 'event', input.name);
  if (!existing) return { created: true, entity: await createEvent(db, actor, input) };
  const patch = patchOf(input);
  return { created: false, entity: await updateEventRow(db, actor, existing.id, patch) };
}

export async function deleteEvent(db: Executor, actor: Actor, id: string): Promise<void> {
  assertRole(actor, 'admin');
  const row = await resolveRef(db, actor.clubId, 'event', id);
  try {
    await inTransaction(db, async (tx) => {
      const deleted = await tx.delete(events).where(and(eq(events.id, row.id), eq(events.clubId, actor.clubId))).returning({ id: events.id });
      if (deleted.length === 0) throw notFound('event');
      await writeAudit(tx, actor, 'event.delete', row.id, { name: row.name });
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) throw conflict('inUse');
    throw error;
  }
}

/** `get_event_history`: ordered vs. consumed per category and variety, newest edition first. */
export async function getEventHistory(db: Executor, actor: Actor, input: Input<'get_event_history'>) {
  const event = await resolveRef(db, actor.clubId, 'event', input.event);
  const catalog = await loadCatalog(db, actor.clubId);
  const editionRows = await db
    .select()
    .from(editions)
    .where(eq(editions.eventId, event.id))
    .orderBy(desc(editions.year), desc(editions.eventDate))
    .limit(input.maxEditions);
  const lines = editionRows.length ? await db.select().from(orderLines).where(inArray(orderLines.editionId, editionRows.map((e) => e.id))) : [];

  const history = buildEventHistory({
    eventId: event.id,
    editions: editionRows.map((e) => ({
      editionId: e.id,
      year: e.year,
      eventDate: e.eventDate,
      status: e.status,
      headcount: e.headcount,
      orderAssumed: e.orderAssumed,
      lines: lines.filter((l) => l.editionId === e.id),
    })),
    articles: articleInfos(catalog),
    varieties: varietyInfos(catalog),
    categories: categoryInfos(catalog),
  });

  const litres = (ml: number | null) => (ml === null ? null : ml / 1000);
  return {
    event: { id: event.id, name: event.name },
    editions: history.editions.map((e) => ({ editionId: e.editionId, year: e.year, status: e.status, headcount: e.headcount, orderAssumed: e.orderAssumed })),
    categories: history.categories.map((category) => ({
      categoryId: category.categoryId,
      category: need(catalog.categories, category.categoryId, 'category').name,
      totals: category.totals.map((cell, column) => ({
        year: history.editions[column]!.year,
        orderedLiters: cell.orderedMl / 1000,
        consumedLiters: litres(cell.consumedMl),
      })),
      varieties: category.varieties.map((variety) => ({
        varietyId: variety.varietyId,
        variety: need(catalog.varieties, variety.varietyId, 'variety').name,
        cells: variety.cells.map((cell, column) => ({
          year: history.editions[column]!.year,
          orderedUnits: cell.orderedUnits,
          consumedUnits: cell.consumedUnits,
          orderedLiters: cell.orderedMl / 1000,
          consumedLiters: litres(cell.consumedMl),
          soldOut: cell.soldOut,
        })),
      })),
    })),
  };
}
