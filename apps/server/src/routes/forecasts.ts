import { z } from 'zod';
import { LOCALES } from '@crate-planner/domain';
import { requireActor, requireRole } from '../auth/context.js';
import { parse } from '../errors.js';
import { TOOLS } from '../mcp/contract.js';
import { applySuggestion, suggestOrder } from '../services/forecasts.js';
import { idParam, withRefKeysIn } from '../services/params.js';
import type { RouteModule } from './deps.js';

const localeQuery = z.object({ locale: z.enum(LOCALES).optional() });

export const forecastRoutes: RouteModule = async (app, { db }) => {
  // Suggesting changes nothing in the order, so viewers may run it (the result is only stored for later apply).
  app.post('/api/editions/:id/forecast', { preHandler: requireRole('viewer') }, async (request) => {
    const actor = requireActor(request);
    const { locale } = parse(localeQuery, request.query);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const edition = { editionId: idParam(request.params, 'edition') };
    const input = parse(TOOLS.suggest_order.inputSchema, { ...body, edition });
    return suggestOrder(db, locale ? { ...actor, locale } : actor, input);
  });

  app.post('/api/forecasts/:id/apply', { preHandler: requireRole('editor') }, async (request) => {
    const body = withRefKeysIn(request.body ?? {}, 'adjustments', { articleId: 'article' }) as Record<string, unknown>;
    const input = parse(TOOLS.apply_suggestion.inputSchema, { ...body, forecastId: idParam(request.params, 'forecast') });
    return applySuggestion(db, requireActor(request), input);
  });
};
