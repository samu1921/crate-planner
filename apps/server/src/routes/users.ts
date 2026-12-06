import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { LOCALES, ROLES } from '@crate-planner/domain';
import { hashPassword } from '../auth/password.js';
import { requireActor, requireRole } from '../auth/context.js';
import { deleteUserSessions } from '../auth/sessions.js';
import type { Executor } from '../db/client.js';
import { clubs, users } from '../db/schema.js';
import { ApiError, conflict, notFound, parse } from '../errors.js';
import { writeAudit } from '../services/audit.js';
import { newPassword } from './auth.js';
import type { RouteModule } from './deps.js';

const createBody = z.object({
  username: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[\p{L}\p{N}._@-]+$/u),
  password: newPassword,
  role: z.enum(ROLES),
  locale: z.enum(LOCALES).optional(),
});
const updateBody = z.object({ role: z.enum(ROLES).optional(), password: newPassword.optional(), locale: z.enum(LOCALES).optional() });
const userId = z.uuid();

const userView = (u: typeof users.$inferSelect) => ({ id: u.id, username: u.username, role: u.role, locale: u.locale, createdAt: u.createdAt });

const isUniqueViolation = (error: unknown) => (error as { code?: string; cause?: { code?: string } })?.code === '23505' || (error as { cause?: { code?: string } })?.cause?.code === '23505';

/** A club always keeps at least one admin, or nobody could manage users and settings any more. */
async function ensureAnotherAdmin(tx: Executor, clubId: string, leavingId: string) {
  // Locking the admin rows serialises two admins demoting each other at the same time.
  const admins = await tx.select({ id: users.id }).from(users).where(and(eq(users.clubId, clubId), eq(users.role, 'admin'))).for('update');
  if (!admins.some((a) => a.id !== leavingId)) throw conflict('lastAdmin');
}

export const userRoutes: RouteModule = async (app, { db }) => {
  const admin = { preHandler: requireRole('admin') };

  app.get('/api/users', admin, async (request) => ({
    users: (await db.select().from(users).where(eq(users.clubId, requireActor(request).clubId)).orderBy(asc(users.username))).map(userView),
  }));

  app.post('/api/users', admin, async (request, reply) => {
    const actor = requireActor(request);
    const body = parse(createBody, request.body);
    const passwordHash = await hashPassword(body.password);
    try {
      const created = await db.transaction(async (tx) => {
        const [club] = await tx.select({ defaultLocale: clubs.defaultLocale }).from(clubs).where(eq(clubs.id, actor.clubId)).limit(1);
        const [row] = await tx
          .insert(users)
          .values({ clubId: actor.clubId, username: body.username, passwordHash, role: body.role, locale: body.locale ?? club?.defaultLocale ?? 'de' })
          .returning();
        await writeAudit(tx, actor, 'user.create', row!.id, { username: row!.username, role: row!.role });
        return row!;
      });
      return reply.code(201).send({ user: userView(created) });
    } catch (error) {
      // The unique index is the authority; a pre-check alone would race with a second admin.
      if (isUniqueViolation(error)) throw conflict('usernameTaken');
      throw error;
    }
  });

  app.patch('/api/users/:id', admin, async (request) => {
    const actor = requireActor(request);
    const id = parse(userId, (request.params as { id: string }).id);
    const body = parse(updateBody, request.body);
    const passwordHash = body.password ? await hashPassword(body.password) : undefined;
    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(users).where(and(eq(users.id, id), eq(users.clubId, actor.clubId))).limit(1);
      if (!current) throw notFound('user');
      if (body.role && body.role !== 'admin' && current.role === 'admin') await ensureAnotherAdmin(tx, actor.clubId, id);
      const [row] = await tx
        .update(users)
        .set({ ...(body.role && { role: body.role }), ...(body.locale && { locale: body.locale }), ...(passwordHash && { passwordHash }) })
        .where(eq(users.id, id))
        .returning();
      await writeAudit(tx, actor, 'user.update', id, {
        ...(body.role && { role: body.role }),
        ...(body.locale && { locale: body.locale }),
        ...(passwordHash && { passwordReset: true }),
      });
      return row!;
    });
    // A password reset ends every session of that user (the admin's own session stays: they are resetting their own)
    if (passwordHash && id !== actor.userId) await deleteUserSessions(db, id);
    return { user: userView(updated) };
  });

  app.delete('/api/users/:id', admin, async (request, reply) => {
    const actor = requireActor(request);
    const id = parse(userId, (request.params as { id: string }).id);
    if (id === actor.userId) throw new ApiError(409, 'cannotDeleteSelf');
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(users).where(and(eq(users.id, id), eq(users.clubId, actor.clubId))).limit(1);
      if (!current) throw notFound('user');
      if (current.role === 'admin') await ensureAnotherAdmin(tx, actor.clubId, id);
      // Sessions go with the user (cascade); audit rows keep existing without their author (set null)
      await tx.delete(users).where(eq(users.id, id));
      await writeAudit(tx, actor, 'user.delete', id, { username: current.username });
    });
    return reply.code(204).send();
  });
};
