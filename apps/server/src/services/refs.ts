import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../db/client.js';
import { articles, categories, editions, events, suppliers, varieties } from '../db/schema.js';
import { ApiError, notFound } from '../errors.js';
import { validationError } from './support.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TABLES = { supplier: suppliers, category: categories, variety: varieties, event: events, article: articles } as const;
type Tables = typeof TABLES;
export type RefEntity = keyof Tables;
type Row<E extends RefEntity> = Tables[E]['$inferSelect'];

/**
 * Resolves "uuid or exact name (case-insensitive)" within one club.
 * - uuid that is not in this club: 404 notFound (also what other clubs' ids look like)
 * - unknown name: 400 unknownRef { entity, ref }
 * - several rows with that name: 400 ambiguousRef { entity, ref, candidates }
 * `scope` narrows by an extra condition, e.g. the articles of one supplier.
 */
export async function resolveRef<E extends RefEntity>(
  db: Executor,
  clubId: string,
  entity: E,
  ref: string,
  scope?: SQL,
): Promise<Row<E>> {
  // The tables share `id`, `clubId` and `name`; the generic row type is restored at the end.
  const table = TABLES[entity] as typeof suppliers;
  const wanted = ref.trim();
  if (UUID.test(wanted)) {
    const [row] = await db.select().from(table).where(and(eq(table.id, wanted.toLowerCase()), eq(table.clubId, clubId), scope)).limit(1);
    if (!row) throw notFound(entity);
    return row as Row<E>;
  }
  const rows = await db
    .select()
    .from(table)
    .where(and(eq(table.clubId, clubId), sql`lower(${table.name}) = lower(${wanted})`, scope))
    .limit(10);
  if (rows.length === 0) throw new ApiError(400, 'unknownRef', { entity, ref });
  if (rows.length > 1) throw new ApiError(400, 'ambiguousRef', { entity, ref, candidates: rows.map((r) => ({ id: r.id, name: r.name })) });
  return rows[0] as Row<E>;
}

export interface EditionRefInput {
  editionId?: string | undefined;
  event?: string | undefined;
  year?: number | undefined;
}

/** `{ editionId }` or `{ event, year }`. */
export async function resolveEdition(db: Executor, clubId: string, ref: EditionRefInput): Promise<typeof editions.$inferSelect> {
  if (ref.editionId !== undefined) {
    const [row] = await db.select().from(editions).where(and(eq(editions.id, ref.editionId), eq(editions.clubId, clubId))).limit(1);
    if (!row) throw notFound('edition');
    return row;
  }
  if (ref.event === undefined || ref.year === undefined) throw validationError('edition', 'Give editionId, or event and year');
  const event = await resolveRef(db, clubId, 'event', ref.event);
  const [row] = await db.select().from(editions).where(and(eq(editions.eventId, event.id), eq(editions.year, ref.year))).limit(1);
  if (!row) throw notFound('edition');
  return row;
}

/** Like `resolveRef` by name, but "no such row" is `undefined` (upserts create it then). */
export async function findByName<E extends RefEntity>(
  db: Executor,
  clubId: string,
  entity: E,
  name: string,
  scope?: SQL,
): Promise<Row<E> | undefined> {
  const table = TABLES[entity] as typeof suppliers;
  const rows = await db
    .select()
    .from(table)
    .where(and(eq(table.clubId, clubId), sql`lower(${table.name}) = lower(${name.trim()})`, scope))
    .limit(10);
  if (rows.length > 1) throw new ApiError(400, 'ambiguousRef', { entity, ref: name, candidates: rows.map((r) => ({ id: r.id, name: r.name })) });
  return rows[0] as Row<E> | undefined;
}
