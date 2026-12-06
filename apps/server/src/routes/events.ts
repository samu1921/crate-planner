import { z } from 'zod';
import { requireActor, requireRole } from '../auth/context.js';
import { parse } from '../errors.js';
import { TOOLS } from '../mcp/contract.js';
import * as service from '../services/events.js';
import { booleanQuery, idParam, withRefKeys } from '../services/params.js';
import type { RouteModule } from './deps.js';

const eventBody = TOOLS.upsert_event.inputSchema.omit({ id: true });
const eventKeys = { defaultSupplierId: 'defaultSupplier', referenceEventId: 'referenceEvent' };

export const eventRoutes: RouteModule = async (app, { db }) => {
  const viewer = { preHandler: requireRole('viewer') };

  app.get('/api/events', viewer, async (request) =>
    service.listEvents(db, requireActor(request), { includeInactive: booleanQuery(request, 'includeInactive') ?? false }),
  );
  app.post('/api/events', { preHandler: requireRole('editor') }, async (request, reply) =>
    reply.code(201).send({ event: await service.createEvent(db, requireActor(request), parse(eventBody, withRefKeys(request.body, eventKeys))) }),
  );
  app.get('/api/events/:id', viewer, async (request) => ({ event: await service.getEvent(db, requireActor(request), idParam(request.params, 'event')) }));
  app.patch('/api/events/:id', { preHandler: requireRole('editor') }, async (request) => ({
    event: await service.updateEvent(db, requireActor(request), idParam(request.params, 'event'), parse(eventBody.partial(), withRefKeys(request.body, eventKeys))),
  }));
  app.delete('/api/events/:id', { preHandler: requireRole('admin') }, async (request, reply) => {
    await service.deleteEvent(db, requireActor(request), idParam(request.params, 'event'));
    return reply.code(204).send();
  });
  app.get('/api/events/:id/history', viewer, async (request) => {
    const query = parse(z.object({ maxEditions: z.coerce.number().int().min(1).max(20).default(5) }), request.query);
    return service.getEventHistory(db, requireActor(request), { event: idParam(request.params, 'event'), maxEditions: query.maxEditions });
  });
};
