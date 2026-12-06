import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { LOCALES } from '@crate-planner/domain';
import { dummyPasswordHash, hashPassword, verifyPassword } from '../auth/password.js';
import { requireActor, requireRole, type SessionUser } from '../auth/context.js';
import { setSessionCookie } from '../auth/hook.js';
import { createSession, deleteSession, deleteUserSessions, SESSION_COOKIE } from '../auth/sessions.js';
import { clubs, users } from '../db/schema.js';
import { ApiError, parse } from '../errors.js';
import type { RouteModule } from './deps.js';

/** Passwords of all accounts: at least 12 characters, like the first admin's. */
export const newPassword = z.string().min(12).max(500);
const passwordBody = z.object({ current: z.string().min(1).max(500), next: newPassword });
const loginBody = z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(500) });
const meBody = z.object({ locale: z.enum(LOCALES) });

/** Brute-force protection: a handful of attempts per client and quarter hour. */
const attemptLimit = { rateLimit: { max: 10, timeWindow: '15 minutes' } };

export const authRoutes: RouteModule = async (app, deps) => {
  const { db } = deps;

  app.post('/api/auth/login', { config: attemptLimit }, async (request, reply) => {
    const { username, password } = parse(loginBody, request.body);
    const [row] = await db
      .select({ user: users, shortName: clubs.shortName })
      .from(users)
      .innerJoin(clubs, eq(clubs.id, users.clubId))
      .where(eq(users.username, username))
      .limit(1);
    const valid = await verifyPassword(row?.user.passwordHash ?? (await dummyPasswordHash()), password);
    if (!row || !valid) throw new ApiError(401, 'invalidCredentials');

    const { token, expiresAt } = await createSession(db, row.user.id, deps.sessionTtlHours);
    setSessionCookie(reply, deps, token, expiresAt);
    const user: SessionUser = {
      id: row.user.id,
      username: row.user.username,
      role: row.user.role,
      locale: row.user.locale,
      club: { id: row.user.clubId, shortName: row.shortName },
    };
    return { user };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await deleteSession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  /** `{ user: null }` when signed out: not an error, every page asks this once. */
  app.get('/api/auth/me', async (request) => ({ user: request.sessionUser }));

  app.patch('/api/auth/me', { preHandler: requireRole('viewer') }, async (request) => {
    const { locale } = parse(meBody, request.body);
    await db.update(users).set({ locale }).where(eq(users.id, requireActor(request).userId));
    return { user: { ...request.sessionUser!, locale } };
  });

  /** Changes the own password; every other session of the user is signed out. */
  app.post('/api/auth/password', { preHandler: requireRole('viewer'), config: attemptLimit }, async (request, reply) => {
    const { current, next } = parse(passwordBody, request.body);
    const actor = requireActor(request);
    const [user] = await db.select().from(users).where(eq(users.id, actor.userId)).limit(1);
    if (!user || !(await verifyPassword(user.passwordHash, current))) throw new ApiError(401, 'invalidCredentials');
    await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, user.id));
    await deleteUserSessions(db, user.id, request.cookies[SESSION_COOKIE]);
    return reply.code(204).send();
  });
};
