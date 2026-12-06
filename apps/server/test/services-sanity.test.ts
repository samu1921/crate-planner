import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { articles, editions, events, orderLines } from '../src/db/schema.js';
import { TOOLS } from '../src/mcp/contract.js';
import { listAudit } from '../src/services/audit.js';
import * as services from '../src/services/index.js';
import { actorWithToken, setupSeededApp } from './helpers.js';
import { closeTestDatabase, databaseAvailable } from './setup.js';

describe.skipIf(!databaseAvailable)('service layer: end to end on the example club', () => {
  let ctx: Awaited<ReturnType<typeof setupSeededApp>>;

  beforeAll(async () => {
    ctx = await setupSeededApp();
  });
  afterAll(async () => {
    await ctx.app.close();
    await closeTestDatabase();
  });

  const lineRows = async (event: string, year: number) =>
    ctx.db
      .select({ no: articles.supplierArticleNo, name: articles.name, ordered: orderLines.orderedPackages, consumed: orderLines.consumedUnits, soldOut: orderLines.soldOut, origin: orderLines.origin })
      .from(orderLines)
      .innerJoin(editions, eq(editions.id, orderLines.editionId))
      .innerJoin(events, eq(events.id, editions.eventId))
      .innerJoin(articles, eq(articles.id, orderLines.articleId))
      .where(and(eq(events.name, event), eq(editions.year, year)));

  it('settles both Weihnachtsfeier editions from their invoices with the ground-truth consumption', async () => {
    const l25 = await lineRows('Weihnachtsfeier', 2025);
    // 2 crates of 20 + 17 single bottles billed under the same article number
    expect(l25.find((l) => l.no === '536')).toMatchObject({ consumed: 57, ordered: 6 });
    expect(l25.every((l) => l.consumed !== null)).toBe(true);

    const soldOut = [...(await lineRows('Weihnachtsfeier', 2024)).map((l) => ['2024', l] as const), ...l25.map((l) => ['2025', l] as const)].filter(([, l]) => l.soldOut);
    expect(soldOut.map(([year, l]) => `${year} ${l.no}`).sort()).toEqual(['2024 10126', '2025 745']);
  });

  it('prefills a new edition and suggests the expected order for "same as last year"', async () => {
    const created = await services.createEdition(ctx.db, ctx.editor.actor, TOOLS.create_edition.inputSchema.parse({ event: 'Weihnachtsfeier', year: 2026, handoverAt: '2026-12-11T16:00' }));
    TOOLS.create_edition.outputSchema.parse(created);
    expect(created).toMatchObject({
      status: 'draft',
      version: 1,
      handover: 'pickup',
      location: 'Vereinsheim Beispielstadt',
      invoiceRecipient: 'Musikverein Beispielstadt e.V.',
      contactName: 'Max Mustermann',
      ordererName: 'Erika Beispiel',
      handoverAt: '2026-12-11T16:00',
      supplier: { name: 'Getränke Muster' },
      lines: [],
    });

    const suggestion = await services.suggestOrder(ctx.db, ctx.editor.actor, TOOLS.suggest_order.inputSchema.parse({ edition: { event: 'Weihnachtsfeier', year: 2026 } }));
    TOOLS.suggest_order.outputSchema.parse(suggestion);
    expect(suggestion.status).toBe('ok');
    expect(suggestion.basis).toEqual({ source: 'event', event: 'Weihnachtsfeier', years: [2025, 2024] });
    const packages = Object.fromEntries(suggestion.lines.map((l) => [l.variety, l.suggestedPackages]));
    expect(packages).toMatchObject({
      Export: 4,
      Pils: 2,
      Apfelschorle: 2,
      'Cola Mix': 3,
      Zitronenlimonade: 1,
      Mineralwasser: 3,
      'Stilles Wasser': 2,
      Fanta: 1,
      Cola: 2,
      'Cola Zero': 2,
    });
    expect(suggestion.lines.find((l) => l.variety === 'Cola Zero')).toMatchObject({ packageLabel: '12 × 0,5 l' });
    expect(packages['Wein rot']).toBeGreaterThanOrEqual(5);
    expect(packages['Wein rot']).toBeLessThanOrEqual(7);
    expect(packages['Wein weiß']).toBeGreaterThanOrEqual(4);
    expect(packages['Wein weiß']).toBeLessThanOrEqual(6);
    expect(packages['Wein rosé']).toBeGreaterThanOrEqual(3);
    expect(packages['Wein rosé']).toBeLessThanOrEqual(4);
    expect(suggestion.categories.find((c) => c.category === 'Bier')?.explanation).toContain('Bier: 36,1 l');
    expect(suggestion.lines.every((l) => l.explanation.length > 0 && l.currentPackages === null)).toBe(true);

    const applied = await services.applySuggestion(ctx.db, ctx.editor.actor, TOOLS.apply_suggestion.inputSchema.parse({ forecastId: suggestion.forecastId }));
    TOOLS.apply_suggestion.outputSchema.parse(applied);
    expect(applied.version).toBe(2);
    expect(applied.lines).toHaveLength(suggestion.lines.length);
    for (const line of applied.lines) {
      expect(line).toMatchObject({ origin: 'suggestion', manualOverride: false });
      expect(line.orderedPackages).toBe(line.suggestedPackages);
      expect(line.explanation).toBeTruthy();
    }
    expect(applied.lines.find((l) => l.variety.name === 'Export')?.explanation).toContain('Export');
  });

  it('answers the chat scenario: a new juice needs a quantity from the user', async () => {
    const change = { edition: { event: 'Weihnachtsfeier', year: 2026 }, demandFactor: 1.1, remove: ['Wein rosé'], add: [{ variety: 'Orangensaft' }] };
    const asked = await services.suggestOrder(ctx.db, ctx.editor.actor, TOOLS.suggest_order.inputSchema.parse(change));
    TOOLS.suggest_order.outputSchema.parse(asked);
    expect(asked.status).toBe('needsInput');
    expect(asked.lines).toEqual([]);
    expect(asked.missing).toEqual([expect.objectContaining({ kind: 'categoryDemandUnknown', category: 'Saft', varieties: ['Orangensaft'], question: expect.stringContaining('Saft') })]);

    const answered = await services.suggestOrder(
      ctx.db,
      ctx.editor.actor,
      TOOLS.suggest_order.inputSchema.parse({ ...change, add: [{ variety: 'Orangensaft', manualPackages: 1 }] }),
    );
    TOOLS.suggest_order.outputSchema.parse(answered);
    expect(answered.status).toBe('ok');
    expect(answered.lines.find((l) => l.variety === 'Orangensaft')).toMatchObject({ suggestedPackages: 1, article: { name: 'Orangensaft 1,0 l' } });
    expect(answered.lines.find((l) => l.variety === 'Wein rosé')).toBeUndefined();
    expect(answered.removed).toEqual([expect.objectContaining({ variety: 'Wein rosé' })]);

    // A needsInput forecast cannot be applied
    await expect(services.applySuggestion(ctx.db, ctx.editor.actor, { forecastId: asked.forecastId, overwriteManual: false, keepOthers: false, adjustments: [] })).rejects.toMatchObject({ status: 400, code: 'validation' });
  });

  it('every tool-equivalent service returns a view that parses with the tool output schema', async () => {
    const { db } = ctx;
    const { actor } = ctx.editor;
    const edition = { event: 'Weihnachtsfeier', year: 2025 };
    const parse = <K extends keyof typeof TOOLS>(tool: K, view: unknown) => TOOLS[tool].outputSchema.parse(view);

    parse('list_events', await services.listEvents(db, actor, TOOLS.list_events.inputSchema.parse({})));
    parse('get_event_history', await services.getEventHistory(db, actor, TOOLS.get_event_history.inputSchema.parse({ event: 'Weihnachtsfeier' })));
    parse('get_edition', await services.getEdition(db, actor, TOOLS.get_edition.inputSchema.parse({ edition })));
    parse('list_assortment', await services.listAssortment(db, actor, TOOLS.list_assortment.inputSchema.parse({})));
    parse('list_assortment', await services.listAssortment(db, actor, TOOLS.list_assortment.inputSchema.parse({ supplier: 'Getränke Muster', includeInactive: true })));
    parse('update_edition', await services.updateEdition(db, actor, TOOLS.update_edition.inputSchema.parse({ edition: { event: 'Weihnachtsfeier', year: 2026 }, headcount: 80, notes: 'Hallo' })));
    parse('set_order_lines', await services.setOrderLines(db, actor, TOOLS.set_order_lines.inputSchema.parse({ edition: { event: 'Weihnachtsfeier', year: 2026 }, lines: [{ article: 'Kaiser Export', packages: 5 }] })));
    parse('upsert_category', await services.upsertCategory(db, actor, TOOLS.upsert_category.inputSchema.parse({ name: 'Saft', bufferPercent: 30 })));
    parse('upsert_variety', await services.upsertVariety(db, actor, TOOLS.upsert_variety.inputSchema.parse({ name: 'Multivitamin', category: 'Saft', substitute: 'Orangensaft', substituteFactor: 0.8 })));
    parse('upsert_article', await services.upsertArticle(db, actor, TOOLS.upsert_article.inputSchema.parse({ supplier: 'Getränke Muster', variety: 'Multivitamin', name: 'Granini Multi', volumeMl: 1000, unitsPerPackage: 6 })));
    parse('upsert_supplier', await services.upsertSupplier(db, actor, TOOLS.upsert_supplier.inputSchema.parse({ name: 'Getränke Muster', phone: '+49 1' })));
    parse('upsert_event', await services.upsertEvent(db, actor, TOOLS.upsert_event.inputSchema.parse({ name: 'Sommerfest', referenceEvent: 'Herbstkonzert', defaultSupplier: 'Getränke Muster' })));
    const invoiceView = await services.getInvoice(db, actor, { edition: { event: 'Weihnachtsfeier', year: 2025 } });
    parse('record_invoice', invoiceView);
    parse('confirm_invoice_mapping', invoiceView);
    parse('apply_invoice', await services.applyInvoice(db, actor, TOOLS.apply_invoice.inputSchema.parse({ invoiceId: invoiceView.invoiceId })));
  });

  it('writes audit rows with the channel of the actor', async () => {
    const mcp = await actorWithToken(ctx.db, ctx.club.id, 'editor', 'mcp');
    await services.updateEdition(ctx.db, mcp.actor, TOOLS.update_edition.inputSchema.parse({ edition: { event: 'Weihnachtsfeier', year: 2026 }, notes: 'via Claude' }));
    const audit = (await listAudit(ctx.db, ctx.club.id, 200)).entries;
    expect(audit.find((a) => a.action === 'edition.update' && a.channel === 'mcp')).toMatchObject({ clientId: 'test-client', userId: mcp.actor.userId });
    expect(audit.find((a) => a.action === 'edition.create' && a.channel === 'web')).toBeDefined();
    expect(audit.find((a) => a.action === 'invoice.apply')).toBeDefined();
  });
});
