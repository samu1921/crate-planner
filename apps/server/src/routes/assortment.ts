import { z } from 'zod';
import { requireActor, requireRole } from '../auth/context.js';
import { parse } from '../errors.js';
import { TOOLS } from '../mcp/contract.js';
import * as service from '../services/assortment.js';
import { booleanQuery, idParam, withRefKeys } from '../services/params.js';
import type { RouteModule } from './deps.js';

const supplierBody = TOOLS.upsert_supplier.inputSchema.omit({ id: true });
const categoryBody = TOOLS.upsert_category.inputSchema.omit({ id: true });
const varietyBody = TOOLS.upsert_variety.inputSchema.omit({ id: true });
const articleBody = TOOLS.upsert_article.inputSchema.omit({ id: true });

const varietyKeys = { categoryId: 'category', substituteVarietyId: 'substitute' };
const articleKeys = { supplierId: 'supplier', varietyId: 'variety' };

const listQuery = z.object({
  supplierId: z.uuid().optional(),
  varietyId: z.uuid().optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
});

export const assortmentRoutes: RouteModule = async (app, { db }) => {
  const viewer = { preHandler: requireRole('viewer') };
  const editor = { preHandler: requireRole('editor') };
  const admin = { preHandler: requireRole('admin') };

  app.get('/api/assortment', viewer, async (request) => {
    const query = parse(z.object({ supplier: z.string().min(1).optional() }), request.query);
    return service.listAssortment(db, requireActor(request), { includeInactive: booleanQuery(request, 'includeInactive') ?? false, ...query });
  });

  // --- suppliers ---
  app.get('/api/suppliers', viewer, async (request) => service.listSuppliers(db, requireActor(request)));
  app.post('/api/suppliers', editor, async (request, reply) =>
    reply.code(201).send({ supplier: await service.createSupplier(db, requireActor(request), parse(supplierBody, request.body)) }),
  );
  app.patch('/api/suppliers/:id', editor, async (request) => ({
    supplier: await service.updateSupplier(db, requireActor(request), idParam(request.params, 'supplier'), parse(supplierBody.partial(), request.body)),
  }));
  app.delete('/api/suppliers/:id', admin, async (request, reply) => {
    await service.deleteSupplier(db, requireActor(request), idParam(request.params, 'supplier'));
    return reply.code(204).send();
  });

  // --- categories ---
  app.get('/api/categories', viewer, async (request) => service.listCategories(db, requireActor(request)));
  app.post('/api/categories', editor, async (request, reply) =>
    reply.code(201).send({ category: await service.createCategory(db, requireActor(request), parse(categoryBody, request.body)) }),
  );
  app.patch('/api/categories/:id', editor, async (request) => ({
    category: await service.updateCategory(db, requireActor(request), idParam(request.params, 'category'), parse(categoryBody.partial(), request.body)),
  }));
  app.delete('/api/categories/:id', admin, async (request, reply) => {
    await service.deleteCategory(db, requireActor(request), idParam(request.params, 'category'));
    return reply.code(204).send();
  });

  // --- varieties ---
  app.get('/api/varieties', viewer, async (request) => service.listVarieties(db, requireActor(request)));
  app.post('/api/varieties', editor, async (request, reply) =>
    reply.code(201).send({ variety: await service.createVariety(db, requireActor(request), parse(varietyBody, withRefKeys(request.body, varietyKeys))) }),
  );
  app.patch('/api/varieties/:id', editor, async (request) => ({
    variety: await service.updateVariety(db, requireActor(request), idParam(request.params, 'variety'), parse(varietyBody.partial(), withRefKeys(request.body, varietyKeys))),
  }));
  app.delete('/api/varieties/:id', admin, async (request, reply) => {
    await service.deleteVariety(db, requireActor(request), idParam(request.params, 'variety'));
    return reply.code(204).send();
  });

  // --- articles ---
  app.get('/api/articles', viewer, async (request) => {
    const query = parse(listQuery, request.query);
    return service.listArticles(db, requireActor(request), { ...query, includeInactive: query.includeInactive === 'true' });
  });
  app.post('/api/articles', editor, async (request, reply) =>
    reply.code(201).send({ article: await service.createArticle(db, requireActor(request), parse(articleBody, withRefKeys(request.body, articleKeys))) }),
  );
  app.patch('/api/articles/:id', editor, async (request) => ({
    article: await service.updateArticle(db, requireActor(request), idParam(request.params, 'article'), parse(articleBody.partial(), withRefKeys(request.body, articleKeys))),
  }));
  app.delete('/api/articles/:id', admin, async (request, reply) => {
    await service.deleteArticle(db, requireActor(request), idParam(request.params, 'article'));
    return reply.code(204).send();
  });
};
