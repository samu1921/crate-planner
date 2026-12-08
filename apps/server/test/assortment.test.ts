import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOLS } from '../src/mcp/contract.js';
import * as services from '../src/services/index.js';
import { actorWithToken, setupSeededApp } from './helpers.js';
import { client, closeTestDatabase, databaseAvailable, otherClub } from './setup.js';

describe.skipIf(!databaseAvailable)('assortment and events', () => {
  let ctx: Awaited<ReturnType<typeof setupSeededApp>>;
  beforeAll(async () => {
    ctx = await setupSeededApp();
  });
  afterAll(async () => {
    await ctx.app.close();
    await closeTestDatabase();
  });

  const editor = () => ctx.editor.actor;

  describe('upserts', () => {
    it('create on the first call, update on the next, matched by name without regard to case', async () => {
      const created = await services.upsertCategory(ctx.db, editor(), { name: 'Heißgetränke', bufferPercent: 10 });
      expect(created).toMatchObject({ created: true, entity: { name: 'Heißgetränke', bufferPercent: 10 } });
      const updated = await services.upsertCategory(ctx.db, editor(), { name: 'heißgetränke', bufferPercent: 40 });
      expect(updated).toMatchObject({ created: false, entity: { id: created.entity.id, name: 'Heißgetränke', bufferPercent: 40 } });
      const renamed = await services.upsertCategory(ctx.db, editor(), { id: created.entity.id, name: 'Warme Getränke' });
      expect(renamed).toMatchObject({ created: false, entity: { id: created.entity.id, name: 'Warme Getränke', bufferPercent: 40 } });
    });

    it('reports a name that is taken', async () => {
      const first = await services.upsertCategory(ctx.db, editor(), { name: 'Kaffee' });
      await expect(services.upsertCategory(ctx.db, editor(), { id: first.entity.id, name: 'Bier' })).rejects.toMatchObject({ status: 409, code: 'nameTaken' });
      await expect(services.createCategory(ctx.db, editor(), { name: 'Bier' })).rejects.toMatchObject({ status: 409, code: 'nameTaken' });
    });

    it('creates a variety in its category and links substitutes without cycles', async () => {
      const tea = await services.upsertVariety(ctx.db, editor(), { name: 'Tee', category: 'Kaffee' });
      expect(tea).toMatchObject({ created: true, entity: { category: 'Kaffee', substitute: null, substituteFactor: 1, active: true } });
      await expect(services.upsertVariety(ctx.db, editor(), { name: 'Tee' })).resolves.toMatchObject({ created: false });
      await services.upsertVariety(ctx.db, editor(), { name: 'Mokka', category: 'Kaffee', substitute: 'Tee', substituteFactor: 0.5 });
      await expect(services.upsertVariety(ctx.db, editor(), { name: 'Tee', substitute: 'Mokka' })).rejects.toMatchObject({ status: 400, code: 'substituteCycle' });
      await expect(services.upsertVariety(ctx.db, editor(), { name: 'Tee', substitute: 'Tee' })).rejects.toMatchObject({ code: 'substituteCycle' });
      await expect(services.upsertVariety(ctx.db, editor(), { name: 'Neu ohne Kategorie' })).rejects.toMatchObject({ code: 'validation' });
    });

    it('creates articles, finds them again by article number or name, and demands what creation needs', async () => {
      const base = { supplier: 'Getränke Muster', variety: 'Tee', name: 'Teebeutel Box', volumeMl: 250, unitsPerPackage: 10, supplierArticleNo: 'T-1' };
      const created = await services.upsertArticle(ctx.db, editor(), base);
      expect(created).toMatchObject({ created: true, entity: { packageLabel: '10 × 0,25 l', supplier: 'Getränke Muster', variety: 'Tee', active: true } });
      expect(await services.upsertArticle(ctx.db, editor(), { supplier: 'Getränke Muster', name: 'Anders benannt', supplierArticleNo: 'T-1' })).toMatchObject({ created: false, entity: { id: created.entity.id, name: 'Anders benannt' } });
      expect(await services.upsertArticle(ctx.db, editor(), { supplier: 'Getränke Muster', name: 'anders benannt', unitsPerPackage: 12, packageLabel: '12er' })).toMatchObject({ created: false, entity: { packageLabel: '12er', unitsPerPackage: 12 } });
      await expect(services.upsertArticle(ctx.db, editor(), { supplier: 'Getränke Muster', name: 'Unvollständig' })).rejects.toMatchObject({ code: 'validation' });
      await expect(services.upsertArticle(ctx.db, editor(), { name: 'Ohne Lieferant' })).rejects.toMatchObject({ code: 'validation' });
      await expect(services.createArticle(ctx.db, editor(), { ...base, name: 'Doppelt' })).rejects.toMatchObject({ code: 'nameTaken' });
    });

    it('hides inactive entries unless asked and filters by supplier', async () => {
      await services.upsertArticle(ctx.db, editor(), { supplier: 'Getränke Muster', name: 'anders benannt', active: false });
      const names = (view: Awaited<ReturnType<typeof services.listAssortment>>) => view.categories.flatMap((c) => c.varieties.flatMap((v) => v.articles.map((a) => a.name)));
      expect(names(await services.listAssortment(ctx.db, editor(), { includeInactive: false }))).not.toContain('Anders benannt');
      expect(names(await services.listAssortment(ctx.db, editor(), { includeInactive: true }))).toContain('Anders benannt');
      const other = await services.upsertSupplier(ctx.db, editor(), { name: 'Leerer Lieferant' });
      const filtered = await services.listAssortment(ctx.db, editor(), { includeInactive: true, supplier: other.entity.id });
      expect(filtered.categories.every((c) => c.varieties.length === 0)).toBe(true);
      expect(filtered.suppliers.map((s) => s.name)).toContain('Getränke Muster');
    });

    it('upserts events with defaults, supplier and reference, and refuses reference cycles', async () => {
      const summer = await services.upsertEvent(ctx.db, editor(), { name: 'Sommerfest', defaultHandover: 'pickup', defaultSupplier: 'Getränke Muster', referenceEvent: 'Herbstkonzert', defaultLocation: 'Wiese' });
      expect(summer).toMatchObject({ created: true, entity: { referenceEvent: 'Herbstkonzert', defaultSupplier: 'Getränke Muster', defaultHandover: 'pickup', defaultLocation: 'Wiese' } });
      await expect(services.upsertEvent(ctx.db, editor(), { name: 'Herbstkonzert', referenceEvent: 'Sommerfest' })).rejects.toMatchObject({ status: 400, code: 'referenceCycle' });
      await expect(services.upsertEvent(ctx.db, editor(), { name: 'Herbstkonzert', referenceEvent: 'Herbstkonzert' })).rejects.toMatchObject({ code: 'referenceCycle' });
      const cleared = await services.upsertEvent(ctx.db, editor(), { name: 'Sommerfest', referenceEvent: null, defaultLocation: null });
      expect(cleared.entity).toMatchObject({ referenceEvent: null, defaultLocation: null });
    });

    it('lists events with their editions, newest first, and hides inactive ones', async () => {
      await services.upsertEvent(ctx.db, editor(), { name: 'Sommerfest', active: false });
      const visible = await services.listEvents(ctx.db, ctx.viewer.actor, { includeInactive: false });
      expect(visible.events.map((e) => e.name)).toEqual(['Herbstkonzert', 'Weihnachtsfeier']);
      expect(visible.events.find((e) => e.name === 'Weihnachtsfeier')?.editions.map((e) => e.year)).toEqual([2025, 2024]);
      expect((await services.listEvents(ctx.db, ctx.viewer.actor, { includeInactive: true })).events.map((e) => e.name)).toContain('Sommerfest');
    });
  });

  describe('permissions', () => {
    it('lets viewers read but not write, in the service layer', async () => {
      const viewer = ctx.viewer.actor;
      await expect(services.upsertSupplier(ctx.db, viewer, { name: 'X' })).rejects.toMatchObject({ status: 403, code: 'forbidden' });
      await expect(services.upsertEvent(ctx.db, viewer, { name: 'X' })).rejects.toMatchObject({ status: 403 });
      await expect(services.listAssortment(ctx.db, viewer, { includeInactive: false })).resolves.toBeDefined();
    });

    it('needs an admin to delete, and answers inUse for referenced rows', async () => {
      const category = (await services.upsertCategory(ctx.db, editor(), { name: 'Löschbar' })).entity;
      await expect(services.deleteCategory(ctx.db, editor(), category.id)).rejects.toMatchObject({ status: 403, details: { required: 'admin' } });
      await services.deleteCategory(ctx.db, ctx.admin.actor, category.id);
      await expect(services.deleteCategory(ctx.db, ctx.admin.actor, category.id)).rejects.toMatchObject({ status: 404 });

      const bier = (await services.listAssortment(ctx.db, editor(), { includeInactive: true })).categories.find((c) => c.name === 'Bier')!;
      await expect(services.deleteCategory(ctx.db, ctx.admin.actor, bier.id)).rejects.toMatchObject({ status: 409, code: 'inUse' });
      const article = bier.varieties[0]!.articles[0]!;
      await expect(services.deleteArticle(ctx.db, ctx.admin.actor, article.id)).rejects.toMatchObject({ status: 409, code: 'inUse' });
      const supplier = (await services.listSuppliers(ctx.db, editor())).suppliers.find((s) => s.name === 'Getränke Muster')!;
      await expect(services.deleteSupplier(ctx.db, ctx.admin.actor, supplier.id)).rejects.toMatchObject({ code: 'inUse' });
      const event = (await services.listEvents(ctx.db, editor(), { includeInactive: true })).events.find((e) => e.name === 'Weihnachtsfeier')!;
      await expect(services.deleteEvent(ctx.db, ctx.admin.actor, event.id)).rejects.toMatchObject({ code: 'inUse' });
    });

    it('keeps other clubs out', async () => {
      const other = await otherClub(ctx.db);
      const foreign = await actorWithToken(ctx.db, other.club.id, 'admin');
      expect((await services.listAssortment(ctx.db, foreign.actor, { includeInactive: true })).categories).toEqual([]);
      const mine = (await services.listSuppliers(ctx.db, editor())).suppliers[0]!;
      await expect(services.updateSupplier(ctx.db, foreign.actor, mine.id, { phone: '1' })).rejects.toMatchObject({ status: 404, details: { entity: 'supplier' } });
      await expect(services.deleteSupplier(ctx.db, foreign.actor, mine.id)).rejects.toMatchObject({ status: 404 });
      // the same name in another club is a different row
      await expect(services.createSupplier(ctx.db, foreign.actor, { name: mine.name })).resolves.toMatchObject({ name: mine.name });
    });
  });

  describe('REST', () => {
    it('serves the assortment tree and creates, patches and deletes entities with the right roles', async () => {
      const viewer = client(ctx.app, ctx.viewer.token);
      const editorCall = client(ctx.app, ctx.editor.token);
      const admin = client(ctx.app, ctx.admin.token);

      const tree = (await viewer('GET', '/api/assortment')).json();
      TOOLS.list_assortment.outputSchema.parse(tree);
      expect(tree.categories.find((c: { name: string }) => c.name === 'Bier').id).toBeDefined();

      expect((await viewer('POST', '/api/suppliers', { name: 'Viewer GmbH' })).statusCode).toBe(403);
      expect((await client(ctx.app)('GET', '/api/suppliers')).statusCode).toBe(401);

      const created = await editorCall('POST', '/api/suppliers', { name: 'REST GmbH', email: 'rest@example.org' });
      expect(created.statusCode).toBe(201);
      const supplier = created.json().supplier;
      expect((await editorCall('POST', '/api/suppliers', { name: 'REST GmbH' })).json()).toEqual({ error: 'nameTaken' });
      expect((await editorCall('PATCH', `/api/suppliers/${supplier.id}`, { phone: '555' })).json().supplier).toMatchObject({ name: 'REST GmbH', phone: '555' });
      expect((await editorCall('PATCH', `/api/suppliers/${supplier.id}`, { email: 'no-email' })).json().error).toBe('validation');
      expect((await editorCall('PATCH', '/api/suppliers/not-a-uuid', { phone: '1' })).statusCode).toBe(404);
      expect((await editorCall('DELETE', `/api/suppliers/${supplier.id}`)).statusCode).toBe(403);
      expect((await admin('DELETE', `/api/suppliers/${supplier.id}`)).statusCode).toBe(204);

      const category = (await editorCall('POST', '/api/categories', { name: 'REST-Kategorie', bufferPercent: 15 })).json().category;
      const variety = await editorCall('POST', '/api/varieties', { name: 'REST-Sorte', categoryId: category.id });
      expect(variety.statusCode).toBe(201);
      expect(variety.json().variety).toMatchObject({ category: 'REST-Kategorie', categoryId: category.id });
      const supplierId = tree.suppliers[0].id;
      const article = await editorCall('POST', '/api/articles', { name: 'REST-Artikel', supplierId, varietyId: variety.json().variety.id, volumeMl: 330, unitsPerPackage: 24 });
      expect(article.json().article).toMatchObject({ packageLabel: '24 × 0,33 l', variety: 'REST-Sorte' });
      const filtered = (await viewer('GET', `/api/articles?varietyId=${variety.json().variety.id}`)).json();
      expect(filtered.articles).toHaveLength(1);
      const ordered = await editorCall('PATCH', `/api/varieties/${variety.json().variety.id}`, { sortOrder: -5 });
      expect(ordered.json().variety.sortOrder).toBe(-5);
      const customised = await editorCall('PATCH', `/api/articles/${article.json().article.id}`, { packageLabel: 'Kiste à 24' });
      expect(customised.json().article).toMatchObject({ packageLabel: 'Kiste à 24', customPackageLabel: 'Kiste à 24' });
      expect(article.json().article.customPackageLabel).toBeNull();
      const fresh = (await viewer('GET', '/api/assortment')).json();
      const treeArticle = fresh.categories.flatMap((c: any) => c.varieties).flatMap((v: any) => v.articles).find((a: any) => a.name === 'REST-Artikel');
      expect(treeArticle.customPackageLabel).toBe('Kiste à 24');
      expect((await editorCall('PATCH', `/api/varieties/${variety.json().variety.id}`, { substituteVarietyId: variety.json().variety.id })).json().error).toBe('substituteCycle');

      const event = await editorCall('POST', '/api/events', { name: 'REST-Fest', defaultSupplierId: supplierId });
      expect(event.statusCode).toBe(201);
      const eventId = event.json().event.id;
      expect((await viewer('GET', `/api/events/${eventId}`)).json().event).toMatchObject({ name: 'REST-Fest', editions: [], defaultSupplierId: supplierId });
      expect((await editorCall('PATCH', `/api/events/${eventId}`, { referenceEventId: eventId })).json().error).toBe('referenceCycle');
      expect((await admin('DELETE', `/api/events/${eventId}`)).statusCode).toBe(204);
    });

    it('serves the event history with names and the maxEditions limit', async () => {
      const viewer = client(ctx.app, ctx.viewer.token);
      const event = (await services.listEvents(ctx.db, editor(), { includeInactive: false })).events.find((e) => e.name === 'Weihnachtsfeier')!;
      const history = (await viewer('GET', `/api/events/${event.id}/history`)).json();
      TOOLS.get_event_history.outputSchema.parse(history);
      expect(history.editions.map((e: { year: number }) => e.year)).toEqual([2025, 2024]);
      const beer = history.categories.find((c: { category: string }) => c.category === 'Bier');
      // 2025: Export 57 bottles consumed of 0,5 l, Pils 22 of 0,33 l
      const export_ = beer.varieties.find((v: { variety: string }) => v.variety === 'Export');
      expect(export_.cells[0]).toMatchObject({ year: 2025, consumedUnits: 57, consumedLiters: 28.5 });
      const limited = (await viewer('GET', `/api/events/${event.id}/history?maxEditions=1`)).json();
      expect(limited.editions).toHaveLength(1);
      expect((await viewer('GET', `/api/events/${event.id}/history?maxEditions=0`)).json().error).toBe('validation');
    });
  });
});
