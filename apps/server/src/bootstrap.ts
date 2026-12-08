import { asc, eq } from 'drizzle-orm';
import { hashPassword } from './auth/password.js';
import { MIN_PASSWORD_LENGTH } from './config.js';
import type { Db } from './db/client.js';
import { clubs, users } from './db/schema.js';

/**
 * Makes sure a club exists: creates one from CLUB_NAME / CLUB_SHORT_NAME only when the database has none.
 * An existing club is never changed, so the variables can stay set. With several clubs the oldest is returned.
 */
export async function ensureClub(db: Db, name: string, shortName: string): Promise<{ club: typeof clubs.$inferSelect; created: boolean }> {
  const [existing] = await db.select().from(clubs).orderBy(asc(clubs.createdAt)).limit(1);
  if (existing) return { club: existing, created: false };
  const [club] = await db.insert(clubs).values({ name, shortName }).returning();
  return { club: club!, created: true };
}

/**
 * Creates the first admin of `clubId` from ADMIN_USERNAME / ADMIN_PASSWORD if that user does not exist yet.
 * An existing user is never changed, so the variables can stay set.
 */
export async function ensureAdmin(
  db: Db,
  clubId: string,
  username: string | undefined,
  password: string | undefined,
): Promise<'created' | 'exists' | 'skipped' | 'passwordMissing'> {
  if (!username) return 'skipped';
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
  if (existing) return 'exists';
  if (!password) return 'passwordMissing';
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
  await db.insert(users).values({ clubId, username, passwordHash: await hashPassword(password), role: 'admin' });
  return 'created';
}
