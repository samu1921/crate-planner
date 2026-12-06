import { z } from 'zod';
import { requireActor, requireRole } from '../auth/context.js';
import { parse } from '../errors.js';
import { listAudit } from '../services/audit.js';
import type { RouteModule } from './deps.js';

const query = z.object({
  /** Entries older than this id (paging backwards) */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const auditRoutes: RouteModule = async (app, { db }) => {
  app.get('/api/audit', { preHandler: requireRole('admin') }, async (request) => {
    const { before, limit } = parse(query, request.query);
    return listAudit(db, requireActor(request).clubId, limit, before);
  });
};
