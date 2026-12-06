import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { articleAliases, articles, invoices } from '../src/db/schema.js';
import { TOOLS } from '../src/mcp/contract.js';
import * as services from '../src/services/index.js';
import { actorWithToken, setupSeededApp } from './helpers.js';
import { client, closeTestDatabase, databaseAvailable, otherClub } from './setup.js';

type Line = { supplierArticleNo?: string | null; description: string; quantity: number; packageHint?: string | null; unitPrice: number; lineTotal: number };

const line = (no: string | null, description: string, quantity: number, packageHint: string | null, unitPrice: number): Line => ({
  supplierArticleNo: no,
  description,
  quantity,
  packageHint,
  unitPrice,
  lineTotal: Math.round(quantity * unitPrice * 100) / 100,
});
const total = (lines: Line[]) => Math.round(lines.reduce((sum, l) => sum + l.lineTotal * 100, 0)) / 100;

describe.skipIf(!databaseAvailable)('invoices', () => {
  let ctx: Awaited<ReturnType<typeof setupSeededApp>>;
  let year = 2040;
  let edition = { event: 'Herbstkonzert', year };

  beforeAll(async () => {
    ctx = await setupSeededApp();
  });
  afterAll(async () => {
    await ctx.app.close();
    await closeTestDatabase();
  });
  // A fresh draft per test with 2 crates Export (40 bottles) and 2 crates Coca-Cola (48 bottles) ordered
  beforeEach(async () => {
    edition = { event: 'Herbstkonzert', year: ++year };
    await services.createEdition(ctx.db, ctx.editor.actor, TOOLS.create_edition.inputSchema.parse(edition));
    await services.setOrderLines(ctx.db, ctx.editor.actor, TOOLS.set_order_lines.inputSchema.parse({ edition, lines: [{ article: 'Kaiser Export', packages: 2 }, { article: 'Coca-Cola', packages: 2 }] }));
  });

  const record = (lines: Line[], extra: Record<string, unknown> = {}, actor = ctx.editor.actor, invoiceTotal = total(lines)) =>
    services.recordInvoice(ctx.db, actor, TOOLS.record_invoice.inputSchema.parse({ edition, lines, total: invoiceTotal, ...extra }));
  const confirm = (invoiceId: string, mappings: unknown[], extra: Record<string, unknown> = {}) =>
    services.confirmInvoiceMapping(ctx.db, ctx.editor.actor, TOOLS.confirm_invoice_mapping.inputSchema.parse({ invoiceId, mappings, ...extra }));
  const apply = (invoiceId: string, force = false, actor = ctx.editor.actor) => services.applyInvoice(ctx.db, actor, TOOLS.apply_invoice.inputSchema.parse({ invoiceId, force }));
  const lineOf = (view: { lines: { orderLineId: string; article: { name: string }; consumedUnits: number | null; soldOut: boolean; origin: string; orderedPackages: number }[] }, name: string) => view.lines.find((l) => l.article.name === name);

  const clean = [line('536', 'Kaiser Export', 2, '20 x 0,50 l', 18.49), line('7020', 'Coca Cola', 1, '24 x 0,33 l', 19.99)];

  it('matches by article number, previews the consumption and applies a clean invoice on request', async () => {
    const recorded = await record(clean);
    TOOLS.record_invoice.outputSchema.parse(recorded);
    expect(recorded).toMatchObject({ status: 'pending_review', unmatchedCount: 0, canApply: true });
    expect(recorded.lines.map((l) => [l.status, l.via, l.units])).toEqual([['matched', 'articleNo', 40], ['matched', 'articleNo', 24]]);
    expect(recorded.consumptionPreview).toEqual([
      { article: 'Kaiser Export', units: 40, orderedUnits: 40, soldOut: true },
      { article: 'Coca-Cola', units: 24, orderedUnits: 48, soldOut: false },
    ]);
    expect(recorded.edition.status).toBe('draft');

    const applied = await record(clean, { apply: true });
    expect(applied.status).toBe('applied');
    const view = await services.getEdition(ctx.db, ctx.editor.actor, { edition });
    expect(view).toMatchObject({ status: 'settled', invoice: { status: 'applied', canApply: true } });
    expect(lineOf(view, 'Kaiser Export')).toMatchObject({ consumedUnits: 40, soldOut: true });
    expect(lineOf(view, 'Coca-Cola')).toMatchObject({ consumedUnits: 24, soldOut: false });
  });

  it('does not apply on request while a line is unmatched, and refuses a manual apply', async () => {
    const lines = [...clean, line(null, 'Hausmarke Spezial', 1, '20 x 0,50 l', 12)];
    const recorded = await record(lines, { apply: true });
    expect(recorded).toMatchObject({ status: 'pending_review', unmatchedCount: 1, canApply: false });
    expect(recorded.lines[2]).toMatchObject({ status: 'unmatched', article: null, units: null });
    expect(recorded.consumptionPreview).toEqual([]);
    // an unmatched line is never forced through
    await expect(apply(recorded.invoiceId, true)).rejects.toMatchObject({ status: 409, code: 'invoiceUnmatched', details: { lineIndexes: [2] } });
    expect((await services.getEdition(ctx.db, ctx.editor.actor, { edition })).status).toBe('draft');
  });

  it('learns from a confirmed mapping: the alias matches the same line on the next invoice', async () => {
    const lines = [...clean, line(null, 'Hausmarke Spezial', 1, '20 x 0,50 l', 12)];
    const recorded = await record(lines);
    const confirmed = await confirm(recorded.invoiceId, [{ lineIndex: 2, article: 'Wasseralfinger Spezial' }]);
    TOOLS.confirm_invoice_mapping.outputSchema.parse(confirmed);
    expect(confirmed).toMatchObject({ unmatchedCount: 0, canApply: true });
    expect(confirmed.lines[2]).toMatchObject({ status: 'matched', via: 'confirmed', article: { name: 'Wasseralfinger Spezial' }, units: 20 });
    const [alias] = await ctx.db.select().from(articleAliases).where(eq(articleAliases.normalizedName, 'hausmarke spezial'));
    expect(alias).toMatchObject({ supplierArticleNo: null, createdBy: ctx.editor.actor.userId });

    // recording again replaces the invoice; the learned alias matches now
    const again = await record(lines);
    expect(again.invoiceId).toBe(recorded.invoiceId);
    expect(again.lines[2]).toMatchObject({ status: 'matched', via: 'alias', article: { name: 'Wasseralfinger Spezial' } });
    expect(await ctx.db.select().from(invoices).where(eq(invoices.editionId, again.edition.editionId))).toHaveLength(1);

    const result = await apply(again.invoiceId);
    TOOLS.apply_invoice.outputSchema.parse(result);
    // never ordered, so the invoice creates the line
    expect(lineOf(result.edition, 'Wasseralfinger Spezial')).toMatchObject({ orderedPackages: 0, consumedUnits: 20, origin: 'invoice', soldOut: false });
  });

  it('remembers an alias by article number when the line has one, and not when told not to', async () => {
    const lines = [line('X77', 'Frucade Cola Mix Sondergebinde', 1, '20 x 0,50 l', 11)];
    const recorded = await record(lines);
    await confirm(recorded.invoiceId, [{ lineIndex: 0, article: 'Frucade Cola Mix' }], { rememberAlias: false });
    expect(await ctx.db.select().from(articleAliases).where(eq(articleAliases.supplierArticleNo, 'X77'))).toHaveLength(0);
    await confirm(recorded.invoiceId, [{ lineIndex: 0, article: 'Frucade Cola Mix' }]);
    const [alias] = await ctx.db.select().from(articleAliases).where(eq(articleAliases.supplierArticleNo, 'X77'));
    expect(alias).toMatchObject({ normalizedName: null });
    expect((await record(lines)).lines[0]).toMatchObject({ via: 'alias' });
  });

  it('creates an article for a product the store substituted', async () => {
    const lines = [...clean, line('S900', 'Cola Mix Ersatzprodukt', 2, '20 x 0,50 l', 9)];
    const recorded = await record(lines);
    expect(recorded.lines[2]!.status).toBe('unmatched');
    const confirmed = await confirm(recorded.invoiceId, [
      { lineIndex: 2, newArticle: { variety: 'Cola Mix', name: 'Ersatz Cola Mix', volumeMl: 500, unitsPerPackage: 20 } },
    ]);
    expect(confirmed.lines[2]).toMatchObject({ status: 'matched', article: { name: 'Ersatz Cola Mix' }, units: 40 });
    const [created] = await ctx.db.select().from(articles).where(eq(articles.name, 'Ersatz Cola Mix'));
    expect(created).toMatchObject({ supplierArticleNo: 'S900', volumeMl: 500, unitsPerPackage: 20, active: true });

    const result = await apply(recorded.invoiceId);
    expect(lineOf(result.edition, 'Ersatz Cola Mix')).toMatchObject({ orderedPackages: 0, consumedUnits: 40, origin: 'invoice', soldOut: false });
    expect(result.edition.status).toBe('settled');
  });

  it('refuses discrepancies unless forced, and records the force', async () => {
    const wrong = { ...line('536', 'Kaiser Export', 2, '20 x 0,50 l', 18.49), lineTotal: 40 };
    const lines = [wrong, clean[1]!];
    const recorded = await record(lines, {}, ctx.editor.actor, total([wrong, clean[1]!]));
    expect(recorded).toMatchObject({ canApply: false, unmatchedCount: 0 });
    expect(recorded.validation.ok).toBe(false);
    expect(recorded.validation.discrepancies[0]).toMatchObject({ kind: 'lineTotal', lineIndex: 0, message: expect.stringContaining('Zeile 1') });

    await expect(apply(recorded.invoiceId)).rejects.toMatchObject({ status: 409, code: 'invoiceDiscrepancies' });
    expect((await services.getEdition(ctx.db, ctx.editor.actor, { edition })).status).toBe('draft');

    const forced = await apply(recorded.invoiceId, true);
    expect(forced).toMatchObject({ status: 'applied', forced: true });
    expect(forced.edition.status).toBe('settled');
    const [row] = await ctx.db.select().from(invoices).where(eq(invoices.id, recorded.invoiceId));
    expect(row).toMatchObject({ forced: true, appliedBy: ctx.editor.actor.userId });
    expect(row?.appliedAt).toBeInstanceOf(Date);
  });

  it('flags a package that does not fit the matched article', async () => {
    const recorded = await record([line('536', 'Kaiser Export', 2, '24 x 0,50 l', 18.49)]);
    expect(recorded.validation.discrepancies.map((d) => d.kind)).toEqual(['packageMismatch']);
    expect(recorded.canApply).toBe(false);
  });

  it('applies idempotently: again replaces consumption and never doubles it', async () => {
    const recorded = await record(clean);
    const first = await apply(recorded.invoiceId);
    const second = await apply(recorded.invoiceId);
    expect(second.edition.lines.map((l) => [l.article.name, l.consumedUnits, l.soldOut])).toEqual(first.edition.lines.map((l) => [l.article.name, l.consumedUnits, l.soldOut]));
    expect(lineOf(second.edition, 'Kaiser Export')?.consumedUnits).toBe(40);
    expect(second.edition.lines).toHaveLength(2);
  });

  it('drops an invoice-created line when a corrected invoice no longer lists it', async () => {
    const extra = line('S901', 'Fremdlimo', 1, '12 x 1,00 l', 7);
    const recorded = await record([...clean, extra]);
    await confirm(recorded.invoiceId, [{ lineIndex: 2, newArticle: { variety: 'Fanta', name: 'Fremdlimo 12er', volumeMl: 1000, unitsPerPackage: 12 } }]);
    expect(lineOf((await apply(recorded.invoiceId)).edition, 'Fremdlimo 12er')).toBeDefined();
    const corrected = await record(clean);
    expect(lineOf((await apply(corrected.invoiceId)).edition, 'Fremdlimo 12er')).toBeUndefined();
  });

  it('sets sold-out automatically and keeps a value set by hand', async () => {
    const recorded = await record([line('536', 'Kaiser Export', 1, '20 x 0,50 l', 18.49), line('7020', 'Coca Cola', 2, '24 x 0,33 l', 19.99)]);
    const first = (await apply(recorded.invoiceId)).edition;
    expect(lineOf(first, 'Kaiser Export')).toMatchObject({ consumedUnits: 20, soldOut: false });
    expect(lineOf(first, 'Coca-Cola')).toMatchObject({ consumedUnits: 48, soldOut: true });

    // Nobody told us the Coca-Cola ran out for real: pin it the other way round
    const cola = lineOf(first, 'Coca-Cola')!;
    await services.updateOrderLine(ctx.db, ctx.editor.actor, first.editionId, cola.orderLineId, { soldOut: false });
    const again = (await apply(recorded.invoiceId)).edition;
    expect(lineOf(again, 'Coca-Cola')).toMatchObject({ consumedUnits: 48, soldOut: false });
    // the automatic one is still recomputed
    expect(lineOf(again, 'Kaiser Export')?.soldOut).toBe(false);
  });

  it('gives lines that were ordered but not invoiced zero consumption', async () => {
    const recorded = await record([clean[0]!]);
    const result = (await apply(recorded.invoiceId)).edition;
    expect(lineOf(result, 'Coca-Cola')).toMatchObject({ consumedUnits: 0, soldOut: false });
  });

  it('requires a new mapping to be applied again', async () => {
    const recorded = await record(clean);
    await apply(recorded.invoiceId);
    const remapped = await confirm(recorded.invoiceId, [{ lineIndex: 1, article: 'Coca-Cola' }]);
    expect(remapped.status).toBe('pending_review');
    expect((await services.getEdition(ctx.db, ctx.editor.actor, { edition })).invoice).toMatchObject({ status: 'pending_review' });
  });

  it('validates mapping requests', async () => {
    const recorded = await record(clean);
    await expect(confirm(recorded.invoiceId, [{ lineIndex: 9, article: 'Coca-Cola' }])).rejects.toMatchObject({ code: 'validation' });
    await expect(confirm(recorded.invoiceId, [{ lineIndex: 0, article: 'Coca-Cola' }, { lineIndex: 0, article: 'Fanta Orange' }])).rejects.toMatchObject({ code: 'validation' });
    await expect(confirm(recorded.invoiceId, [{ lineIndex: 0, article: 'Nirgendwo' }])).rejects.toMatchObject({ code: 'unknownRef' });
    const other = await services.createSupplier(ctx.db, ctx.editor.actor, { name: 'Fremdlieferant' });
    const foreign = await services.createArticle(ctx.db, ctx.editor.actor, { supplier: other.id, variety: 'Fanta', name: 'Fremd-Fanta', volumeMl: 330, unitsPerPackage: 24 });
    await expect(confirm(recorded.invoiceId, [{ lineIndex: 0, article: foreign.id }])).rejects.toMatchObject({ code: 'validation' });
  });

  it('needs an editor and stays inside the club', async () => {
    await expect(record(clean, {}, ctx.viewer.actor)).rejects.toMatchObject({ status: 403 });
    const recorded = await record(clean);
    await expect(apply(recorded.invoiceId, false, ctx.viewer.actor)).rejects.toMatchObject({ status: 403 });
    const other = await otherClub(ctx.db);
    const foreign = await actorWithToken(ctx.db, other.club.id, 'admin');
    await expect(apply(recorded.invoiceId, false, foreign.actor)).rejects.toMatchObject({ status: 404, details: { entity: 'invoice' } });
    expect((await client(ctx.app, other.token)('POST', `/api/invoices/${recorded.invoiceId}/apply`, {})).statusCode).toBe(404);
    expect((await client(ctx.app, ctx.viewer.token)('POST', `/api/invoices/${recorded.invoiceId}/apply`, {})).statusCode).toBe(403);
  });

  it('works over REST: record, read, map, apply', async () => {
    const call = client(ctx.app, ctx.editor.token);
    const editionId = (await services.getEdition(ctx.db, ctx.editor.actor, { edition })).editionId;
    expect((await call('GET', `/api/editions/${editionId}/invoice`)).json()).toEqual({ error: 'notFound', details: { entity: 'invoice' } });

    const lines = [...clean, line(null, 'Gebinde ohne Nummer', 1, '20 x 0,50 l', 9)];
    const put = await call('PUT', `/api/editions/${editionId}/invoice`, { lines, total: total(lines), invoiceNo: 'RE-1', invoiceDate: '2026-12-01' });
    expect(put.statusCode).toBe(200);
    const view = put.json();
    expect(view).toMatchObject({ status: 'pending_review', unmatchedCount: 1, invoiceNo: 'RE-1' });
    expect((await call('GET', `/api/editions/${editionId}/invoice`)).json().invoiceId).toBe(view.invoiceId);

    const article = (await ctx.db.select().from(articles).where(and(eq(articles.name, 'Wasseralfinger Spezial'))))[0]!;
    const mapped = await call('POST', `/api/invoices/${view.invoiceId}/mapping`, { mappings: [{ lineIndex: 2, articleId: article.id }], rememberAlias: true });
    expect(mapped.statusCode).toBe(200);
    expect(mapped.json().unmatchedCount).toBe(0);

    const applied = await call('POST', `/api/invoices/${view.invoiceId}/apply`, { force: false });
    expect(applied.statusCode).toBe(200);
    expect(applied.json()).toMatchObject({ status: 'applied', edition: { status: 'settled' } });
    const refused = await call('PUT', `/api/editions/${editionId}/invoice`, { lines: [], total: 0 });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe('validation');
  });
});
