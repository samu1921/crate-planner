import type { Role } from '@crate-planner/domain';
import type { Actor } from '../auth/context.js';
import { hasRole } from '../auth/context.js';
import type { Db, Executor, Tx } from '../db/client.js';
import { ApiError } from '../errors.js';

/** Services check the role themselves: the REST preHandler and the MCP tool filter are only the first line. */
export function assertRole(actor: Actor, required: Role): void {
  if (!hasRole(actor.role, required)) throw new ApiError(403, 'forbidden', { required });
}

/**
 * Runs `fn` in a transaction. `db` may already be a transaction (the seed importer wraps whole files); drizzle then
 * opens a savepoint, which the union type cannot express, hence the single cast here.
 */
export function inTransaction<T>(db: Executor, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return (db as Db).transaction(fn);
}

export function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/** The user to attribute changes to. The seed importer's system actor may have none (`userId` empty). */
export const actorUserId = (actor: Actor): string | null => actor.userId || null;

export const validationError = (path: string, message: string, code = 'invalid_value') =>
  new ApiError(400, 'validation', [{ path, code, message }]);

export const todayIn = (timeZone: string, now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** RESTRICT foreign keys report 23001, NO ACTION ones 23503: both mean "still referenced" (or "does not exist" on insert). */
export function isForeignKeyViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return ['23001', '23503'].includes(e?.code ?? '') || ['23001', '23503'].includes(e?.cause?.code ?? '');
}
