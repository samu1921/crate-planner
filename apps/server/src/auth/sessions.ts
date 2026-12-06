import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lt, ne } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { clubs, sessions, users } from '../db/schema.js';
import type { SessionUser } from './context.js';

export const SESSION_COOKIE = 'cp_session';

/** Only this hash is stored, so a database leak does not yield usable cookies. */
const digest = (token: string) => createHash('sha256').update(token).digest('base64url');

/** Extending on every request would write on every request; once a minute is precise enough. */
const REFRESH_AFTER_MS = 60_000;

/** Creates a session and returns the token for the cookie. */
export async function createSession(db: Db, userId: string, ttlHours: number, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + ttlHours * 3600_000);
  await db.insert(sessions).values({ id: digest(token), userId, expiresAt });
  return { token, expiresAt };
}

/**
 * The user behind a cookie token. The lifetime slides: a valid session is extended to `ttlHours` from now, and
 * `refreshedUntil` tells the caller to renew the cookie as well.
 */
export async function findSession(
  db: Db,
  token: string,
  ttlHours: number,
  now = new Date(),
): Promise<{ user: SessionUser; refreshedUntil: Date | null } | null> {
  const [row] = await db
    .select({
      id: users.id,
      username: users.username,
      role: users.role,
      locale: users.locale,
      clubId: users.clubId,
      clubShortName: clubs.shortName,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(clubs, eq(clubs.id, users.clubId))
    .where(and(eq(sessions.id, digest(token)), gt(sessions.expiresAt, now)))
    .limit(1);
  if (!row) return null;

  const wanted = new Date(now.getTime() + ttlHours * 3600_000);
  let refreshedUntil: Date | null = null;
  if (wanted.getTime() - row.expiresAt.getTime() > REFRESH_AFTER_MS) {
    await db.update(sessions).set({ expiresAt: wanted }).where(eq(sessions.id, digest(token)));
    refreshedUntil = wanted;
  }
  return {
    user: { id: row.id, username: row.username, role: row.role, locale: row.locale, club: { id: row.clubId, shortName: row.clubShortName } },
    refreshedUntil,
  };
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, digest(token)));
}

/** Signs a user out everywhere, except (optionally) the session making the change. */
export async function deleteUserSessions(db: Db, userId: string, exceptToken?: string): Promise<void> {
  const keep = exceptToken ? digest(exceptToken) : null;
  await db.delete(sessions).where(keep ? and(eq(sessions.userId, userId), ne(sessions.id, keep)) : eq(sessions.userId, userId));
}

export async function purgeExpiredSessions(db: Db, now = new Date()): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
}
