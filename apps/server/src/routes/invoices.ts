import { requireActor, requireRole } from '../auth/context.js';
import { parse } from '../errors.js';
import { TOOLS } from '../mcp/contract.js';
import { applyInvoice, confirmInvoiceMapping, getInvoice, recordInvoice } from '../services/invoices.js';
import { idParam, withRefKeys, withRefKeysIn } from '../services/params.js';
import type { RouteModule } from './deps.js';

export const invoiceRoutes: RouteModule = async (app, { db }) => {
  app.get('/api/editions/:id/invoice', { preHandler: requireRole('viewer') }, async (request) =>
    getInvoice(db, requireActor(request), { edition: { editionId: idParam(request.params, 'edition') } }),
  );

  app.put('/api/editions/:id/invoice', { preHandler: requireRole('editor') }, async (request) => {
    const edition = { editionId: idParam(request.params, 'edition') };
    const body = withRefKeys(request.body, { supplierId: 'supplier' }) as Record<string, unknown>;
    return recordInvoice(db, requireActor(request), parse(TOOLS.record_invoice.inputSchema, { ...body, edition }));
  });

  app.post('/api/invoices/:id/mapping', { preHandler: requireRole('editor') }, async (request) => {
    const body = withRefKeysIn(request.body, 'mappings', { articleId: 'article' }) as Record<string, unknown>;
    return confirmInvoiceMapping(db, requireActor(request), parse(TOOLS.confirm_invoice_mapping.inputSchema, { ...body, invoiceId: idParam(request.params, 'invoice') }));
  });

  app.post('/api/invoices/:id/apply', { preHandler: requireRole('editor') }, async (request) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return applyInvoice(db, requireActor(request), parse(TOOLS.apply_invoice.inputSchema, { ...body, invoiceId: idParam(request.params, 'invoice') }));
  });
};
