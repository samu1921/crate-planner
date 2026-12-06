import { desc, eq, and, lt } from 'drizzle-orm';
import type { Actor } from '../auth/context.js';
import type { Executor } from '../db/client.js';
import { auditLog, users } from '../db/schema.js';

/**
 * Records who changed what. Services call this inside the same transaction as the change, so a rolled-back
 * write leaves no entry behind. `action` is `<entity>.<verb>`, e.g. 'user.create', 'club.update'.
 */
export async function writeAudit(
  db: Executor,
  actor: Actor,
  action: string,
  entityId?: string,
  details?: Record<string, unknown>,
): Promise<void> {
  await db.insert(auditLog).values({
    clubId: actor.clubId,
    // The seed importer's system actor may have no user row to point at
    userId: actor.userId || null,
    channel: actor.channel,
    clientId: actor.clientId ?? null,
    action,
    entityId: entityId ?? null,
    details: details ?? null,
  });
}

/** Entries of the actor's club, newest first. `before` is an entry id (paging backwards). */
export async function listAudit(db: Executor, clubId: string, limit: number, before?: number) {
  const rows = await db
    .select({
      id: auditLog.id,
      createdAt: auditLog.createdAt,
      userId: auditLog.userId,
      username: users.username,
      channel: auditLog.channel,
      clientId: auditLog.clientId,
      action: auditLog.action,
      entityId: auditLog.entityId,
      details: auditLog.details,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.clubId, clubId), before ? lt(auditLog.id, before) : undefined))
    .orderBy(desc(auditLog.id))
    .limit(limit + 1);
  return { entries: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1]!.id : null };
}
