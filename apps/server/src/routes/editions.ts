import { z } from 'zod';
import { EDITION_STATUSES } from '@crate-planner/domain';
import { requireActor, requireRole } from '../auth/context.js';
import { parse } from '../errors.js';
import { TOOLS } from '../mcp/contract.js';
import * as service from '../services/editions.js';
import { getLatestForecast } from '../services/forecasts.js';
import { idParam, withRefKeys, withRefKeysIn } from '../services/params.js';
import type { RouteModule } from './deps.js';

const editionKeys = { eventId: 'event', supplierId: 'supplier' };
const listQuery = z.object({
  status: z.enum(EDITION_STATUSES).optional(),
  eventId: z.uuid().optional(),
  upcoming: z.enum(['true', 'false']).optional(),
});
const patchLine = z.object({
  orderedPackages: z.number().int().min(0).optional(),
  consumedUnits: z.number().int().min(0).nullable().optional(),
  soldOut: z.boolean().optional(),
  note: z.string().max(200).nullable().optional(),
});

export const editionRoutes: RouteModule = async (app, { db }) => {
  const viewer = { preHandler: requireRole('viewer') };
  const editor = { preHandler: requireRole('editor') };

  app.get('/api/editions', viewer, async (request) => {
    const query = parse(listQuery, request.query);
    return service.listEditions(db, requireActor(request), { ...query, upcoming: query.upcoming === 'true' });
  });

  app.post('/api/editions', editor, async (request, reply) => {
    const input = parse(TOOLS.create_edition.inputSchema, withRefKeys(request.body, editionKeys));
    return reply.code(201).send(await service.createEdition(db, requireActor(request), input));
  });

  app.get('/api/editions/:id', viewer, async (request) => {
    const actor = requireActor(request);
    const editionId = idParam(request.params, 'edition');
    const edition = await service.getEdition(db, actor, { edition: { editionId } });
    return { ...edition, latestForecast: await getLatestForecast(db, actor, editionId) };
  });

  app.patch('/api/editions/:id', editor, async (request) => {
    const edition = { editionId: idParam(request.params, 'edition') };
    const body = withRefKeys(request.body, editionKeys) as Record<string, unknown>;
    // The path decides which edition; an `edition` in the body is ignored
    return service.updateEdition(db, requireActor(request), parse(TOOLS.update_edition.inputSchema, { ...body, edition }));
  });

  app.delete('/api/editions/:id', { preHandler: requireRole('admin') }, async (request, reply) => {
    await service.deleteEdition(db, requireActor(request), { editionId: idParam(request.params, 'edition') });
    return reply.code(204).send();
  });

  app.put('/api/editions/:id/lines', editor, async (request) => {
    const edition = { editionId: idParam(request.params, 'edition') };
    const body = withRefKeysIn(request.body, 'lines', { articleId: 'article' }) as Record<string, unknown>;
    // The REST body says `packages` per line, like the tool
    return service.setOrderLines(db, requireActor(request), parse(TOOLS.set_order_lines.inputSchema, { ...body, edition }));
  });

  app.patch('/api/editions/:id/lines/:lineId', editor, async (request) =>
    service.updateOrderLine(
      db,
      requireActor(request),
      idParam(request.params, 'edition'),
      idParam(request.params, 'orderLine', 'lineId'),
      parse(patchLine, request.body),
    ),
  );
};
