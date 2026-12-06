import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { editions, events, orderLines } from '../src/db/schema.js';
import { TOOLS } from '../src/mcp/contract.js';
import * as services from '../src/services/index.js';
import { actorWithToken, setupSeededApp } from './helpers.js';
import { client, closeTestDatabase, databaseAvailable, otherClub } from './setup.js';

describe.skipIf(!databaseAvailable)('editions', () => {
  let ctx: Awaited<ReturnType<typeof setupSeededApp>>;
  beforeAll(async () => {
    ctx = await setupSeededApp();
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    await ctx.app.close();
    await closeTestDatabase();
  });

  const create = (input: Record<string, unknown>, actor = ctx.editor.actor) => services.createEdition(ctx.db, actor, TOOLS.create_edition.inputSchema.parse(input));
  const update = (input: Record<string, unknown>, actor = ctx.editor.actor) => services.updateEdition(ctx.db, actor, TOOLS.update_edition.inputSchema.parse(input));
  const lines = (input: Record<string, unknown>, actor = ctx.editor.actor) => services.setOrderLines(ctx.db, actor, TOOLS.set_order_lines.inputSchema.parse(input));
  const ref = (event: string, year: number) => ({ event, year });

  it('prefills from the latest edition, then the event defaults, and lets the input win', async () => {
    // 2026 is the latest Herbstkonzert; its location differs from the event default
    await update({ edition: ref('Herbstkonzert', 2026), location: 'Stadthalle', contactName: null });
    const next = await create({ event: 'Herbstkonzert', year: 2027, headcount: 120, eventDate: '2027-10-10' });
    expect(next).toMatchObject({ location: 'Stadthalle', handover: 'delivery', headcount: 120, status: 'draft', version: 1, orderNumber: null });
    // contact was cleared on the previous edition, so the event default applies
    expect(next.contactName).toBe('Max Mustermann');

    const overridden = await create({ event: 'Weihnachtsfeier', year: 2030, location: null, handover: 'delivery' });
    expect(overridden).toMatchObject({ location: null, handover: 'delivery' });
  });

  it('refuses a second edition for the same event and year', async () => {
    await expect(create({ event: 'Herbstkonzert', year: 2027 })).rejects.toMatchObject({ status: 409, code: 'editionExists' });
  });

  it('needs an editor, in the service and not only in the route', async () => {
    await expect(create({ event: 'Herbstkonzert', year: 2031 }, ctx.viewer.actor)).rejects.toMatchObject({ status: 403, code: 'forbidden', details: { required: 'editor' } });
    await expect(update({ edition: ref('Herbstkonzert', 2027), notes: 'x' }, ctx.viewer.actor)).rejects.toMatchObject({ status: 403 });
    await expect(lines({ edition: ref('Herbstkonzert', 2027), lines: [{ article: 'Kaiser Export', packages: 1 }] }, ctx.viewer.actor)).rejects.toMatchObject({ status: 403 });
    // reading is fine
    await expect(services.getEdition(ctx.db, ctx.viewer.actor, { edition: ref('Herbstkonzert', 2027) })).resolves.toMatchObject({ year: 2027 });
  });

  it('detects concurrent changes with expectedVersion and reports the current version', async () => {
    const before = await services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('Herbstkonzert', 2027) });
    const changed = await update({ edition: ref('Herbstkonzert', 2027), expectedVersion: before.version, notes: 'first' });
    expect(changed.version).toBe(before.version + 1);
    await expect(update({ edition: ref('Herbstkonzert', 2027), expectedVersion: before.version, notes: 'second' })).rejects.toMatchObject({
      status: 409,
      code: 'versionConflict',
      details: { currentVersion: changed.version },
    });
    expect((await services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('Herbstkonzert', 2027) })).notes).toBe('first');
  });

  it('increments the version for every change of the edition or its lines, and only then', async () => {
    const v0 = (await services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('Herbstkonzert', 2027) })).version;
    const afterLines = await lines({ edition: ref('Herbstkonzert', 2027), lines: [{ article: 'Kaiser Export', packages: 2 }] });
    expect(afterLines.version).toBe(v0 + 1);
    // the same quantities again change nothing
    expect((await lines({ edition: ref('Herbstkonzert', 2027), lines: [{ article: 'Kaiser Export', packages: 2 }] })).version).toBe(v0 + 1);
    expect((await update({ edition: ref('Herbstkonzert', 2027), notes: 'first' })).version).toBe(v0 + 1);
    const line = afterLines.lines[0]!;
    const patched = await services.updateOrderLine(ctx.db, ctx.editor.actor, afterLines.editionId, line.orderLineId, { note: 'kalt' });
    expect(patched.version).toBe(v0 + 2);
  });

  it('parses local times in the club time zone, with or without seconds and offset', async () => {
    const edition = await update({ edition: ref('Herbstkonzert', 2027), handoverAt: '2027-07-01T16:00:30', returnAt: '2027-07-02T10:00:00+02:00' });
    // 16:00 CEST, and 10:00 at +02:00 is 10:00 in Berlin in summer
    expect(edition).toMatchObject({ handoverAt: '2027-07-01T16:00', returnAt: '2027-07-02T10:00' });
    await expect(update({ edition: ref('Herbstkonzert', 2027), handoverAt: '2027-02-30T16:00' })).rejects.toMatchObject({ status: 400, code: 'validation' });
  });

  describe('order numbers and status moves', () => {
    it('sets order number and date (today in the club time zone) when an edition moves to ordered', async () => {
      // 23:30 UTC on 5 December is already 6 December in Berlin
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-05T23:30:00Z'));
      const ordered = await update({ edition: ref('Herbstkonzert', 2027), status: 'ordered' });
      expect(ordered).toMatchObject({ status: 'ordered', orderDate: '2026-12-06', orderNumber: 'AB-20261206' });

      // a second order on the same day gets a suffix
      await create({ event: 'Herbstkonzert', year: 2028 });
      const second = await update({ edition: ref('Herbstkonzert', 2028), status: 'ordered' });
      expect(second.orderNumber).toBe('AB-20261206-2');
    });

    it('keeps given or existing numbers and moves freely between draft, ordered and delivered', async () => {
      const edition = ref('Herbstkonzert', 2028);
      const back = await update({ edition, status: 'draft' });
      expect(back).toMatchObject({ status: 'draft', orderNumber: 'AB-20261206-2' });
      expect((await update({ edition, status: 'delivered' })).status).toBe('delivered');
      expect((await update({ edition, status: 'ordered' })).orderNumber).toBe('AB-20261206-2');
      const custom = await create({ event: 'Herbstkonzert', year: 2029 });
      const explicit = await update({ edition: ref('Herbstkonzert', 2029), status: 'ordered', orderNumber: 'X-1', orderDate: '2026-11-30' });
      expect(explicit).toMatchObject({ orderNumber: 'X-1', orderDate: '2026-11-30' });
      expect(custom.orderNumber).toBeNull();
    });

    it('refuses an order number another edition has', async () => {
      await expect(update({ edition: ref('Herbstkonzert', 2027), orderNumber: 'X-1' })).rejects.toMatchObject({ status: 409, code: 'nameTaken', details: { field: 'orderNumber' } });
    });

    it('does not let a settled edition change status', async () => {
      await expect(update({ edition: ref('Weihnachtsfeier', 2025), status: 'draft' })).rejects.toMatchObject({ status: 400, code: 'invalidStatusTransition' });
      // facts may still be corrected
      expect((await update({ edition: ref('Weihnachtsfeier', 2025), headcount: 70 })).headcount).toBe(70);
    });
  });

  describe('settled editions', () => {
    it('lock their order lines but accept corrections of consumption and sold-out', async () => {
      await expect(lines({ edition: ref('Weihnachtsfeier', 2025), lines: [{ article: 'Kaiser Export', packages: 1 }] })).rejects.toMatchObject({ status: 409, code: 'editionSettled' });
      const edition = await services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('Weihnachtsfeier', 2025) });
      const line = edition.lines.find((l) => l.supplierArticleNo === '536')!;
      await expect(services.updateOrderLine(ctx.db, ctx.editor.actor, edition.editionId, line.orderLineId, { orderedPackages: 1 })).rejects.toMatchObject({ code: 'editionSettled' });

      const corrected = await services.updateOrderLine(ctx.db, ctx.editor.actor, edition.editionId, line.orderLineId, { consumedUnits: 60 });
      expect(corrected.lines.find((l) => l.orderLineId === line.orderLineId)).toMatchObject({ consumedUnits: 60, soldOut: false });
      const pinned = await services.updateOrderLine(ctx.db, ctx.editor.actor, edition.editionId, line.orderLineId, { soldOut: true });
      expect(pinned.lines.find((l) => l.orderLineId === line.orderLineId)?.soldOut).toBe(true);
      const [row] = await ctx.db.select().from(orderLines).where(eq(orderLines.id, line.orderLineId));
      expect(row?.soldOutManual).toBe(true);
    });
  });

  describe('order lines', () => {
    it('merges, removes with 0, replaces, and flags changed lines as manual', async () => {
      const edition = ref('Herbstkonzert', 2029);
      const first = await lines({ edition, lines: [{ article: 'Kaiser Export', packages: 3, note: 'kalt' }, { article: 'Coca-Cola', packages: 1 }] });
      expect(first.lines.map((l) => [l.article.name, l.orderedPackages, l.manualOverride, l.origin])).toEqual(
        expect.arrayContaining([['Kaiser Export', 3, true, 'manual'], ['Coca-Cola', 1, true, 'manual']]),
      );
      const merged = await lines({ edition, lines: [{ article: 'Coca-Cola', packages: 0 }, { article: 'Fanta Orange', packages: 2 }] });
      expect(merged.lines.map((l) => l.article.name).sort()).toEqual(['Fanta Orange', 'Kaiser Export']);
      const replaced = await lines({ edition, mode: 'replace', lines: [{ article: 'Fanta Orange', packages: 4 }] });
      expect(replaced.lines.map((l) => [l.article.name, l.orderedPackages])).toEqual([['Fanta Orange', 4]]);
      TOOLS.set_order_lines.outputSchema.parse(replaced);
    });

    it('rejects duplicate articles and articles of another supplier', async () => {
      await expect(lines({ edition: ref('Herbstkonzert', 2029), lines: [{ article: 'Fanta Orange', packages: 1 }, { article: 'Fanta Orange', packages: 2 }] })).rejects.toMatchObject({ code: 'validation' });
      const other = await services.createSupplier(ctx.db, ctx.editor.actor, { name: 'Andere GmbH' });
      const article = await services.createArticle(ctx.db, ctx.editor.actor, { supplier: other.id, variety: 'Export', name: 'Fremdbier', volumeMl: 500, unitsPerPackage: 20 });
      await expect(lines({ edition: ref('Herbstkonzert', 2029), lines: [{ article: article.id, packages: 1 }] })).rejects.toMatchObject({ status: 400, code: 'validation' });
    });
  });

  describe('deleting', () => {
    it('is for admins and drafts only', async () => {
      await update({ edition: ref('Herbstkonzert', 2029), status: 'draft' });
      await expect(services.deleteEdition(ctx.db, ctx.editor.actor, ref('Herbstkonzert', 2029))).rejects.toMatchObject({ status: 403 });
      await expect(services.deleteEdition(ctx.db, ctx.admin.actor, ref('Weihnachtsfeier', 2025))).rejects.toMatchObject({ status: 409, code: 'editionNotDraft' });
      const id = (await services.getEdition(ctx.db, ctx.admin.actor, { edition: ref('Herbstkonzert', 2029) })).editionId;
      await services.deleteEdition(ctx.db, ctx.admin.actor, ref('Herbstkonzert', 2029));
      expect(await ctx.db.select().from(editions).where(eq(editions.id, id))).toHaveLength(0);
      expect(await ctx.db.select().from(orderLines).where(eq(orderLines.editionId, id))).toHaveLength(0);
    });
  });

  describe('references and club scoping', () => {
    it('reports unknown and ambiguous names with details', async () => {
      await expect(services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('Nikolausfeier', 2026) })).rejects.toMatchObject({ status: 400, code: 'unknownRef', details: { entity: 'event', ref: 'Nikolausfeier' } });
      await ctx.db.insert(events).values([{ clubId: ctx.club.id, name: 'Fest' }, { clubId: ctx.club.id, name: 'fest' }]);
      const error = await services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('FEST', 2026) }).catch((e: unknown) => e);
      expect(error).toMatchObject({ status: 400, code: 'ambiguousRef', details: { entity: 'event', ref: 'FEST' } });
      expect((error as { details: { candidates: unknown[] } }).details.candidates).toHaveLength(2);
      // matching ignores case
      await expect(services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('weihnachtsfeier', 2025) })).resolves.toMatchObject({ event: 'Weihnachtsfeier' });
    });

    it('treats other clubs as not found, in services and over REST', async () => {
      const other = await otherClub(ctx.db);
      const foreign = await actorWithToken(ctx.db, other.club.id, 'admin');
      const mine = await services.getEdition(ctx.db, ctx.editor.actor, { edition: ref('Weihnachtsfeier', 2025) });
      await expect(services.getEdition(ctx.db, foreign.actor, { edition: { editionId: mine.editionId } })).rejects.toMatchObject({ status: 404, code: 'notFound', details: { entity: 'edition' } });
      await expect(services.getEdition(ctx.db, foreign.actor, { edition: ref('Weihnachtsfeier', 2025) })).rejects.toMatchObject({ code: 'unknownRef' });
      await expect(lines({ edition: { editionId: mine.editionId }, lines: [{ article: 'Kaiser Export', packages: 1 }] }, foreign.actor)).rejects.toMatchObject({ status: 404 });
      expect((await services.listEvents(ctx.db, foreign.actor, { includeInactive: true })).events).toEqual([]);

      const call = client(ctx.app, other.token);
      expect((await call('GET', `/api/editions/${mine.editionId}`)).statusCode).toBe(404);
      expect((await call('PATCH', `/api/editions/${mine.editionId}`, { notes: 'x' })).json()).toEqual({ error: 'notFound', details: { entity: 'edition' } });
      expect((await call('GET', '/api/editions')).json()).toEqual({ editions: [] });
    });
  });

  it('lists summaries with line count and invoice status, and filters', async () => {
    const all = await services.listEditions(ctx.db, ctx.viewer.actor);
    const feier = all.editions.find((e) => e.event === 'Weihnachtsfeier' && e.year === 2025)!;
    expect(feier).toMatchObject({ status: 'settled', invoiceStatus: 'applied' });
    expect(feier.lineCount).toBeGreaterThan(10);
    expect(all.editions.find((e) => e.event === 'Herbstkonzert' && e.year === 2026)).toMatchObject({ invoiceStatus: null, status: 'delivered' });
    const settled = await services.listEditions(ctx.db, ctx.viewer.actor, { status: 'settled' });
    expect(settled.editions.map((e) => e.year).sort()).toEqual([2024, 2025]);
    const upcoming = await services.listEditions(ctx.db, ctx.viewer.actor, { upcoming: true });
    expect(upcoming.editions.map((e) => `${e.event} ${e.year}`)).toEqual(['Herbstkonzert 2027']);
  });
});
