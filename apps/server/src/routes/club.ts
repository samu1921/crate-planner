import { eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { LOCALES } from '@crate-planner/domain';
import { requireActor, requireRole } from '../auth/context.js';
import { assets, clubs } from '../db/schema.js';
import { ApiError, badRequest, notFound, parse } from '../errors.js';
import { isValidTimeZone } from '../lib/time.js';
import { writeAudit } from '../services/audit.js';
import { IMAGE_TYPES, MAX_LOGO_BYTES, sniffImage } from '../services/images.js';
import type { RouteModule } from './deps.js';

const text = (max: number) => z.string().trim().max(max);
/** Optional text where an empty string or null clears the value */
const clearable = (max: number) => text(max).nullable().transform((v) => (v ? v : null));

const updateBody = z
  .object({
    name: text(200).min(1),
    shortName: text(100).min(1),
    legalName: clearable(200),
    ordererName: clearable(200),
    ordererPhone: clearable(100),
    ordererEmail: clearable(200),
    orderNumberPrefix: text(10).min(1),
    standardNote: clearable(2000),
    timezone: z.string().refine(isValidTimeZone, 'unknown time zone'),
    defaultLocale: z.enum(LOCALES),
  })
  .partial();

const clubView = (c: typeof clubs.$inferSelect) => ({
  id: c.id,
  name: c.name,
  shortName: c.shortName,
  legalName: c.legalName,
  logoAssetId: c.logoAssetId,
  ordererName: c.ordererName,
  ordererPhone: c.ordererPhone,
  ordererEmail: c.ordererEmail,
  orderNumberPrefix: c.orderNumberPrefix,
  standardNote: c.standardNote,
  timezone: c.timezone,
  defaultLocale: c.defaultLocale,
});

export const clubRoutes: RouteModule = async (app, { db }) => {
  // Raw image bodies for the logo upload; the bytes are sniffed again in the handler.
  app.addContentTypeParser([...IMAGE_TYPES], { parseAs: 'buffer', bodyLimit: MAX_LOGO_BYTES }, (_request, body, done) => done(null, body));

  const loadClub = async (clubId: string) => {
    const [club] = await db.select().from(clubs).where(eq(clubs.id, clubId)).limit(1);
    if (!club) throw notFound('club');
    return club;
  };

  app.get('/api/club', { preHandler: requireRole('viewer') }, async (request) => ({ club: clubView(await loadClub(requireActor(request).clubId)) }));

  app.patch('/api/club', { preHandler: requireRole('admin') }, async (request) => {
    const actor = requireActor(request);
    const changes = parse(updateBody, request.body);
    const club = await db.transaction(async (tx) => {
      const [row] =
        Object.keys(changes).length > 0
          ? await tx.update(clubs).set(changes).where(eq(clubs.id, actor.clubId)).returning()
          : await tx.select().from(clubs).where(eq(clubs.id, actor.clubId));
      if (!row) throw notFound('club');
      if (Object.keys(changes).length > 0) await writeAudit(tx, actor, 'club.update', actor.clubId, { fields: Object.keys(changes) });
      return row;
    });
    return { club: clubView(club) };
  });

  app.put('/api/club/logo', { preHandler: requireRole('admin'), bodyLimit: MAX_LOGO_BYTES }, async (request) => {
    const actor = requireActor(request);
    const data = request.body;
    if (!Buffer.isBuffer(data) || data.length === 0) throw badRequest('validation', [{ path: 'body', code: 'invalid_type', message: 'image body required' }]);
    if (data.length > MAX_LOGO_BYTES) throw badRequest('imageTooLarge');
    const contentType = sniffImage(data);
    const declared = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (!contentType || contentType !== declared) {
      throw badRequest('validation', [{ path: 'body', code: 'invalid_value', message: 'not a png, jpeg, webp or svg image matching the content type' }]);
    }
    const club = await db.transaction(async (tx) => {
      const previous = (await tx.select({ logoAssetId: clubs.logoAssetId }).from(clubs).where(eq(clubs.id, actor.clubId)).limit(1))[0]?.logoAssetId;
      const [asset] = await tx.insert(assets).values({ clubId: actor.clubId, contentType, data }).returning({ id: assets.id });
      const [row] = await tx.update(clubs).set({ logoAssetId: asset!.id }).where(eq(clubs.id, actor.clubId)).returning();
      if (previous) await tx.delete(assets).where(and(eq(assets.id, previous), eq(assets.clubId, actor.clubId)));
      await writeAudit(tx, actor, 'club.logo.set', asset!.id, { contentType, bytes: data.length });
      return row!;
    });
    return { club: clubView(club) };
  });

  app.delete('/api/club/logo', { preHandler: requireRole('admin') }, async (request, reply) => {
    const actor = requireActor(request);
    await db.transaction(async (tx) => {
      const [club] = await tx.select({ logoAssetId: clubs.logoAssetId }).from(clubs).where(eq(clubs.id, actor.clubId)).limit(1);
      if (!club?.logoAssetId) return;
      // The foreign key sets clubs.logo_asset_id to null when the asset goes
      await tx.delete(assets).where(and(eq(assets.id, club.logoAssetId), eq(assets.clubId, actor.clubId)));
      await writeAudit(tx, actor, 'club.logo.delete', club.logoAssetId);
    });
    return reply.code(204).send();
  });

  app.get('/api/assets/:id', { preHandler: requireRole('viewer') }, async (request, reply) => {
    const actor = requireActor(request);
    const id = z.uuid().safeParse((request.params as { id: string }).id);
    if (!id.success) throw notFound('asset');
    const [row] = await db
      .select({ contentType: assets.contentType, data: assets.data })
      .from(assets)
      .where(and(eq(assets.id, id.data), eq(assets.clubId, actor.clubId)))
      .limit(1);
    if (!row) throw new ApiError(404, 'notFound', { entity: 'asset' });
    return reply
      .header('Content-Type', row.contentType)
      // An id never changes its content. The sandbox keeps scripts in an uploaded SVG from running when it is opened directly.
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .send(row.data);
  });
};
