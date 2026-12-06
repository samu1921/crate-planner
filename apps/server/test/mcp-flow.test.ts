import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { articleAliases } from '../src/db/schema.js';
import { TOOLS, type ToolName } from '../src/mcp/contract.js';
import { call, setupMcpApp, type McpApp } from './mcp-helpers.js';
import { closeTestDatabase, databaseAvailable } from './setup.js';
import { FAKE_PDF } from './pdf-helpers.js';
import type { Client } from '@modelcontextprotocol/client';

const parses = (name: ToolName, data: unknown) => TOOLS[name].outputSchema.parse(data);

describe.skipIf(!databaseAvailable)('MCP: Weihnachtsfeier 2026 from forecast to settled invoice', () => {
  let app: McpApp;
  let client: Client;
  const edition = { event: 'Weihnachtsfeier', year: 2026 };
  let forecastId: string;
  let invoiceId: string;

  beforeAll(async () => {
    app = await setupMcpApp();
    client = await app.connect((await app.mint('editor')).token);
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('creates the edition with prefilled facts', async () => {
    const { data, summary, isError } = await call(client, 'create_edition', { event: 'Weihnachtsfeier', year: 2026, handoverAt: '2026-12-11T16:00' });
    expect(isError).toBe(false);
    parses('create_edition', data);
    expect(data).toMatchObject({ status: 'draft', version: 1, handoverAt: '2026-12-11T16:00' });
    expect(summary).toContain('Weihnachtsfeier 2026');
    expect(summary).toContain('11. Dezember 2026 um 16:00');
  });

  it('suggests the sanity-check quantities with a readable summary', async () => {
    const { data, summary } = await call(client, 'suggest_order', { edition });
    parses('suggest_order', data);
    expect(data.status).toBe('ok');
    forecastId = data.forecastId;
    const packages = Object.fromEntries(data.lines.map((l: { variety: string; suggestedPackages: number }) => [l.variety, l.suggestedPackages]));
    expect(packages).toMatchObject({ Export: 4, Pils: 2, Apfelschorle: 2, 'Cola Mix': 3, Zitronenlimonade: 1, Mineralwasser: 3, 'Stilles Wasser': 2, Fanta: 1, Cola: 2, 'Cola Zero': 2 });
    expect(packages['Wein rot']).toBeGreaterThanOrEqual(5);
    expect(packages['Wein rot']).toBeLessThanOrEqual(7);
    expect(packages['Wein weiß']).toBeGreaterThanOrEqual(4);
    expect(packages['Wein weiß']).toBeLessThanOrEqual(6);
    expect(packages['Wein rosé']).toBeGreaterThanOrEqual(3);
    expect(packages['Wein rosé']).toBeLessThanOrEqual(4);

    expect(summary).toContain(`Prognose ${forecastId}`);
    expect(summary).toContain('4 Kisten (20 × 0,5 l)');
    expect(summary).toContain('2 Kisten (12 × 0,5 l)');
    expect(summary).toContain('Bier: 36,1 l');
    expect(summary).toContain(`apply_suggestion mit forecastId ${forecastId}`);
    // the second text block carries the JSON for clients that ignore structuredContent
    expect(JSON.parse((await client.callTool({ name: 'suggest_order', arguments: { edition } }) as any).content[1].text).forecastId).toBeTruthy();
  });

  it('answers the chat scenario: a new juice needs a quantity from the user', async () => {
    const change = { edition, demandFactor: 1.1, remove: ['Wein rosé'], add: [{ variety: 'Orangensaft' }] };
    const asked = await call(client, 'suggest_order', change);
    parses('suggest_order', asked.data);
    expect(asked.data.status).toBe('needsInput');
    expect(asked.summary).toContain('Frage nach');
    expect(asked.summary).toContain(asked.data.missing[0].question);
    expect(asked.summary).toContain('manualPackages');

    const answered = await call(client, 'suggest_order', { ...change, add: [{ variety: 'Orangensaft', manualPackages: 1 }] });
    parses('suggest_order', answered.data);
    expect(answered.data.status).toBe('ok');
    expect(answered.data.lines.find((l: { variety: string }) => l.variety === 'Orangensaft')).toMatchObject({ suggestedPackages: 1 });
    expect(answered.data.lines.some((l: { variety: string }) => l.variety === 'Wein rosé')).toBe(false);
    expect(answered.summary).toContain('Wein rosé entfällt');
  });

  it('applies the suggestion', async () => {
    const { data, summary, isError } = await call(client, 'apply_suggestion', { forecastId });
    expect(isError).toBe(false);
    parses('apply_suggestion', data);
    expect(data.version).toBe(2);
    expect(data.lines.length).toBeGreaterThan(10);
    expect(summary).toContain('in die Bestellung von Weihnachtsfeier 2026 übernommen');
  });

  it('renders the order PDF behind a link that works without a login', async () => {
    const { data, summary, isError } = await call(client, 'render_order_pdf', { edition });
    expect(isError).toBe(false);
    parses('render_order_pdf', data);
    expect(data).toMatchObject({ locale: 'de' });
    expect(data.url).toMatch(/^http:\/\/localhost:3000\/api\/documents\/[\w-]{40,}$/);
    expect(summary).toContain(data.url);
    expect(summary).toContain('45 Minuten');
    expect(new Date(data.expiresAt).getTime() - Date.now()).toBeGreaterThan(40 * 60_000);

    const download = await app.app.inject({ method: 'GET', url: new URL(data.url).pathname });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toContain('application/pdf');
    expect(download.rawPayload.equals(FAKE_PDF)).toBe(true);
  });

  it('records an invoice with one line it cannot match, learns the mapping and settles the edition', async () => {
    const view = parses('get_edition', (await call(client, 'get_edition', { edition })).data) as { lines: { article: { name: string }; supplierArticleNo: string | null; orderedPackages: number; unitsPerPackage: number; volumeMl: number }[] };
    const hint = (l: (typeof view.lines)[number]) => {
      const size = `${(l.volumeMl / 1000).toFixed(2).replace('.', ',')} l`;
      return l.unitsPerPackage > 1 ? `${l.unitsPerPackage} x ${size}` : size;
    };
    const lines = view.lines.map((l, index) => ({
      // the first line is printed without article number and under a brand name nobody has seen
      supplierArticleNo: index === 0 ? null : l.supplierArticleNo,
      description: index === 0 ? 'Hausmarke Spezial' : l.article.name,
      packageHint: hint(l),
      quantity: l.orderedPackages,
      unitPrice: 10,
      lineTotal: l.orderedPackages * 10,
    }));
    const total = lines.reduce((sum, l) => sum + l.lineTotal, 0);

    const recorded = await call(client, 'record_invoice', { edition, invoiceNo: 'R-2026-1', invoiceDate: '2026-12-14', lines, total });
    expect(recorded.isError).toBe(false);
    parses('record_invoice', recorded.data);
    invoiceId = recorded.data.invoiceId;
    expect(recorded.data).toMatchObject({ status: 'pending_review', unmatchedCount: 1, canApply: false });
    expect(recorded.summary).toContain('Die Rechnung rechnet korrekt.');
    expect(recorded.summary).toContain('1 Position hat noch keinen Artikel');
    expect(recorded.summary).toContain('lineIndex 0 "Hausmarke Spezial"');
    expect(recorded.summary).toContain('confirm_invoice_mapping');
    expect(recorded.summary).toContain(invoiceId);

    const target = view.lines[0]!.article.name;
    const confirmed = await call(client, 'confirm_invoice_mapping', { invoiceId, mappings: [{ lineIndex: 0, article: target }], rememberAlias: true });
    expect(confirmed.isError).toBe(false);
    parses('confirm_invoice_mapping', confirmed.data);
    expect(confirmed.data).toMatchObject({ unmatchedCount: 0, canApply: true });
    expect(confirmed.summary).toContain(`apply_invoice mit invoiceId ${invoiceId}`);
    const aliases = await app.db.select().from(articleAliases).where(eq(articleAliases.normalizedName, 'hausmarke spezial'));
    expect(aliases).toHaveLength(1);

    const applied = await call(client, 'apply_invoice', { invoiceId });
    expect(applied.isError).toBe(false);
    parses('apply_invoice', applied.data);
    expect(applied.data.status).toBe('applied');
    expect(applied.data.edition).toMatchObject({ status: 'settled' });
    expect(applied.summary).toContain('Die Ausgabe ist jetzt abgerechnet');

    const final = await call(client, 'get_edition', { edition });
    expect(final.data).toMatchObject({ status: 'settled', invoice: { status: 'applied' } });
    expect(final.data.lines.every((l: { consumedUnits: number | null }) => l.consumedUnits !== null && l.consumedUnits > 0)).toBe(true);
    expect(final.summary).toContain('Abgerechnet');
    expect(final.summary).toContain('verbraucht');
  });
});
