import { and, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { LOCALES } from '@crate-planner/domain';
import { requireActor, requireRole } from '../auth/context.js';
import { renderedDocuments } from '../db/schema.js';
import { ApiError, parse } from '../errors.js';
import { hashToken, purgeExpiredDocuments, renderOrderPdf } from '../pdf/render.js';
import type { RouteModule } from './deps.js';

const query = z.object({ locale: z.enum(LOCALES).optional() });
const token = z.string().regex(/^[A-Za-z0-9_-]{20,128}$/);

/** `attachment; filename="ascii.pdf"; filename*=UTF-8''ascii.pdf` (RFC 6266 / 5987) */
function disposition(kind: 'attachment' | 'inline', filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export const pdfRoutes: RouteModule = async (app, { db, gotenbergUrl }) => {
  app.get<{ Params: { id: string } }>('/api/editions/:id/pdf', { preHandler: requireRole('viewer') }, async (request, reply) => {
    const actor = requireActor(request);
    const { locale = actor.locale } = parse(query, request.query);
    const { pdf, filename } = await renderOrderPdf({ db, gotenbergUrl }, actor, request.params.id, locale);
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', disposition('attachment', filename))
      .header('Cache-Control', 'no-store')
      .send(pdf);
  });

  // The link itself is the credential, so there is no login; it is random, hashed in the database and short-lived.
  app.get<{ Params: { token: string } }>('/api/documents/:token', async (request, reply) => {
    const parsed = token.safeParse(request.params.token);
    if (!parsed.success) throw new ApiError(404, 'linkExpired');
    const now = new Date();
    await purgeExpiredDocuments(db, now);
    // Expiry is checked here as well: the purge only keeps the table small and must not be what makes a link expire
    const [document] = await db
      .select()
      .from(renderedDocuments)
      .where(and(eq(renderedDocuments.id, hashToken(parsed.data)), gt(renderedDocuments.expiresAt, now)))
      .limit(1);
    if (!document) throw new ApiError(404, 'linkExpired');
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', disposition('inline', document.filename))
      .header('Cache-Control', 'no-store')
      .send(document.pdf);
  });
};
