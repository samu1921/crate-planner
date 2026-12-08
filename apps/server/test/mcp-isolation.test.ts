import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { clubs } from '../src/db/schema.js';
import { storeToken } from '../src/oauth/tokens.js';
import { call, RESOURCE, setupMcpApp, ALL_SCOPES, type McpApp } from './mcp-helpers.js';
import { client as rest, closeTestDatabase, databaseAvailable, signedInUser } from './setup.js';

/** Refs and ids of one club must not resolve for an editor of another club: always `notFound`, never a leak. */
describe.skipIf(!databaseAvailable)('MCP and REST: cross-club isolation', () => {
  let app: McpApp;
  let mine: Client;
  let theirs: Client;
  let theirSession: string;
  let editionId: string;
  let forecastId: string;
  let invoiceId: string;

  beforeAll(async () => {
    app = await setupMcpApp();
    mine = await app.connect((await app.mint('editor')).token);

    const [otherClub] = await app.db.insert(clubs).values({ name: 'Other Club', shortName: 'Other' }).returning();
    const outsider = await signedInUser(app.db, otherClub!.id, 'outsider', 'editor');
    theirSession = outsider.token;
    const { token } = await storeToken(app.db, { kind: 'access', clientId: 'test-client', userId: outsider.user.id, scopes: ALL_SCOPES, resource: RESOURCE, ttlSeconds: 3600 });
    theirs = await app.connect(token);

    const edition = { event: 'Weihnachtsfeier', year: 2026 };
    editionId = (await call(mine, 'create_edition', edition)).data.editionId;
    const suggestion = (await call(mine, 'suggest_order', { edition })).data;
    forecastId = suggestion.forecastId;
    await call(mine, 'apply_suggestion', { forecastId });
    const view = (await call(mine, 'get_edition', { edition })).data as { lines: { article: { name: string }; supplierArticleNo: string | null; orderedPackages: number; unitsPerPackage: number; volumeMl: number }[] };
    const lines = view.lines.map((l) => ({
      supplierArticleNo: null,
      description: `Unknown ${l.article.name}`,
      packageHint: `${l.unitsPerPackage} x ${(l.volumeMl / 1000).toFixed(2).replace('.', ',')} l`,
      quantity: l.orderedPackages,
      unitPrice: 10,
      lineTotal: l.orderedPackages * 10,
    }));
    const recorded = await call(mine, 'record_invoice', { edition, invoiceNo: 'R-1', invoiceDate: '2026-12-14', lines, total: lines.reduce((sum, l) => sum + l.lineTotal, 0) });
    invoiceId = recorded.data.invoiceId;
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  const expectNotFound = (result: { isError: boolean; summary: string }) => {
    expect(result.isError).toBe(true);
    expect(result.summary).toMatch(/^notFound:/);
  };

  it('apply_suggestion with the forecastId of another club is notFound', async () => {
    expectNotFound(await call(theirs, 'apply_suggestion', { forecastId }));
  });

  it("suggest_order, get_edition and update_edition with another club's editionId are notFound", async () => {
    const edition = { editionId };
    expectNotFound(await call(theirs, 'suggest_order', { edition }));
    expectNotFound(await call(theirs, 'get_edition', { edition }));
    expectNotFound(await call(theirs, 'update_edition', { edition, status: 'ordered' }));
  });

  it("an event name of another club does not resolve either", async () => {
    const result = await call(theirs, 'suggest_order', { edition: { event: 'Weihnachtsfeier', year: 2026 } });
    expect(result.isError).toBe(true);
    expect(result.summary).not.toContain(editionId);
  });

  it("confirm_invoice_mapping and apply_invoice with another club's invoice id are notFound (MCP)", async () => {
    expectNotFound(await call(theirs, 'confirm_invoice_mapping', { invoiceId, mappings: [{ lineIndex: 0, article: 'anything' }] }));
    expectNotFound(await call(theirs, 'apply_invoice', { invoiceId }));
  });

  it("confirm_invoice_mapping with another club's invoice id is 404 notFound (REST)", async () => {
    const response = await rest(app.app, theirSession)('POST', `/api/invoices/${invoiceId}/mapping`, { mappings: [{ lineIndex: 0, article: 'anything' }] });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe('notFound');
  });

  it('the owner still reaches all of it', async () => {
    expect((await call(mine, 'get_edition', { edition: { editionId } })).isError).toBe(false);
  });
});
