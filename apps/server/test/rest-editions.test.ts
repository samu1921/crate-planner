import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { articles } from '../src/db/schema.js';
import { TOOLS } from '../src/mcp/contract.js';
import { setupSeededApp } from './helpers.js';
import { client, closeTestDatabase, databaseAvailable } from './setup.js';

describe.skipIf(!databaseAvailable)('REST: editions, lines, forecast', () => {
  let ctx: Awaited<ReturnType<typeof setupSeededApp>>;
  let editionId: string;
  let call: ReturnType<typeof client>;
  const articleId = async (name: string) => (await ctx.db.select().from(articles)).find((a) => a.name === name)!.id;

  beforeAll(async () => {
    ctx = await setupSeededApp();
    call = client(ctx.app, ctx.editor.token);
  });
  afterAll(async () => {
    await ctx.app.close();
    await closeTestDatabase();
  });

  it('creates an edition from ids and refuses a duplicate year', async () => {
    const events = (await call('GET', '/api/events')).json().events as { id: string; name: string }[];
    const event = events.find((e) => e.name === 'Weihnachtsfeier')!;
    const created = await call('POST', '/api/editions', { eventId: event.id, year: 2026, handoverAt: '2026-12-11T16:00', headcount: 90 });
    expect(created.statusCode).toBe(201);
    TOOLS.create_edition.outputSchema.parse(created.json());
    editionId = created.json().editionId;
    expect(created.json()).toMatchObject({ status: 'draft', version: 1, handoverAt: '2026-12-11T16:00', location: 'Vereinsheim Beispielstadt' });

    const again = await call('POST', '/api/editions', { eventId: event.id, year: 2026 });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe('editionExists');
    expect((await call('POST', '/api/editions', { eventId: event.id, year: 1990 })).json().error).toBe('validation');
  });

  it('applies the role matrix to the edition endpoints', async () => {
    const viewer = client(ctx.app, ctx.viewer.token);
    const anonymous = client(ctx.app);
    const endpoints: [string, string, unknown?][] = [
      ['PATCH', `/api/editions/${editionId}`, { notes: 'x' }],
      ['PUT', `/api/editions/${editionId}/lines`, { mode: 'merge', lines: [{ articleId: '00000000-0000-4000-8000-000000000000', packages: 1 }] }],
      ['POST', `/api/forecasts/00000000-0000-4000-8000-000000000000/apply`, {}],
      ['PUT', `/api/editions/${editionId}/invoice`, { lines: [], total: 0 }],
      ['DELETE', `/api/editions/${editionId}`],
    ];
    for (const [method, url, body] of endpoints) {
      expect((await anonymous(method as 'GET', url, body)).statusCode, `anonymous ${method} ${url}`).toBe(401);
      const response = await viewer(method as 'GET', url, body);
      expect(response.statusCode, `viewer ${method} ${url}`).toBe(403);
    }
    expect((await call('DELETE', `/api/editions/${editionId}`)).json()).toEqual({ error: 'forbidden', details: { required: 'admin' } });
    for (const url of ['/api/editions', `/api/editions/${editionId}`, '/api/assortment', '/api/events', `/api/editions/${editionId}/invoice`]) {
      expect((await viewer('GET', url)).statusCode, url).not.toBe(403);
    }
  });

  it('patches facts with optimistic locking and the status rules', async () => {
    const ok = await call('PATCH', `/api/editions/${editionId}`, { expectedVersion: 1, supplierId: undefined, notes: 'Bitte kalt', headcount: 95 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ version: 2, notes: 'Bitte kalt', headcount: 95 });
    const conflict = await call('PATCH', `/api/editions/${editionId}`, { expectedVersion: 1, notes: 'zu spät' });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({ error: 'versionConflict', details: { currentVersion: 2 } });
    expect((await call('PATCH', `/api/editions/${editionId}`, { status: 'settled' })).json().error).toBe('validation');

    const settled = (await call('GET', '/api/editions?status=settled')).json().editions[0];
    const rejected = await call('PATCH', `/api/editions/${settled.editionId}`, { status: 'ordered' });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().error).toBe('invalidStatusTransition');
    expect((await call('PUT', `/api/editions/${settled.editionId}/lines`, { lines: [{ articleId: await articleId('Kaiser Export'), packages: 1 }] })).json().error).toBe('editionSettled');
  });

  it('sets lines by article id, patches a single line and pins sold-out by hand', async () => {
    const put = await call('PUT', `/api/editions/${editionId}/lines`, { mode: 'merge', lines: [{ articleId: await articleId('Kaiser Export'), packages: 4, note: 'kalt' }] });
    expect(put.statusCode).toBe(200);
    const line = put.json().lines[0];
    expect(line).toMatchObject({ orderedPackages: 4, manualOverride: true, origin: 'manual' });
    expect(put.json().version).toBe(3);

    const patched = await call('PATCH', `/api/editions/${editionId}/lines/${line.orderLineId}`, { orderedPackages: 5, soldOut: true });
    expect(patched.json().lines[0]).toMatchObject({ orderedPackages: 5, soldOut: true });
    expect((await call('PATCH', `/api/editions/${editionId}/lines/not-a-uuid`, { orderedPackages: 1 })).statusCode).toBe(404);
    expect((await call('PATCH', `/api/editions/${editionId}/lines/00000000-0000-4000-8000-000000000000`, { orderedPackages: 1 })).json()).toEqual({ error: 'notFound', details: { entity: 'orderLine' } });
    expect((await call('PATCH', `/api/editions/${editionId}/lines/${line.orderLineId}`, { orderedPackages: -1 })).json().error).toBe('validation');
  });

  it('forecasts with an English explanation on request, applies it, and shows the latest forecast on the edition', async () => {
    // start from last year's assortment again
    await call('PUT', `/api/editions/${editionId}/lines`, { mode: 'replace', lines: [{ articleId: await articleId('Kaiser Export'), packages: 1 }] });
    const noLines = await call('POST', `/api/editions/${editionId}/forecast?locale=en`, { demandFactor: 1.1 });
    expect(noLines.statusCode).toBe(200);
    TOOLS.suggest_order.outputSchema.parse(noLines.json());
    expect(noLines.json().categories[0].explanation).toMatch(/ base \(/);
    expect(noLines.json().categories[0].explanation).toMatch(/\d\.\d l/);

    expect((await call('POST', `/api/editions/${editionId}/forecast?locale=fr`, {})).json().error).toBe('validation');
    expect((await call('POST', `/api/editions/${editionId}/forecast`, { remove: ['Nirgendwo'] })).json()).toMatchObject({ error: 'unknownRef', details: { entity: 'variety' } });

    const forecast = noLines.json();
    const applied = await call('POST', `/api/forecasts/${forecast.forecastId}/apply`, { adjustments: [{ articleId: await articleId('Kaiser Export'), packages: 6 }] });
    expect(applied.statusCode).toBe(200);
    expect(applied.json().lines.find((l: { article: { name: string } }) => l.article.name === 'Kaiser Export')).toMatchObject({ orderedPackages: 6, manualOverride: true });
    const stale = await call('POST', `/api/forecasts/${forecast.forecastId}/apply`, {});
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe('forecastStale');

    const page = (await call('GET', `/api/editions/${editionId}`)).json();
    expect(page.latestForecast).toMatchObject({ forecastId: forecast.forecastId, stale: true });
    expect(page.latestForecast.appliedAt).not.toBeNull();
    expect(page.lines.find((l: { article: { name: string } }) => l.article.name === 'Kaiser Export')?.explanation).toBeTruthy();
  });

  it('carries eventId, line notes and handover facts for the web screens', async () => {
    const kaiser = await articleId('Kaiser Export');
    const view = (await call('PUT', `/api/editions/${editionId}/lines`, { mode: 'merge', lines: [{ articleId: kaiser, packages: 6, note: 'kalt stellen' }] })).json();
    TOOLS.get_edition.outputSchema.parse(view);
    const page = (await call('GET', `/api/editions/${editionId}`)).json();
    expect(page.eventId).toEqual(expect.any(String));
    expect(page.lines.find((l: { article: { id: string } }) => l.article.id === kaiser).note).toBe('kalt stellen');
    const lineId = page.lines.find((l: { article: { id: string } }) => l.article.id === kaiser).orderLineId;
    const cleared = (await call('PATCH', `/api/editions/${editionId}/lines/${lineId}`, { note: null })).json();
    expect(cleared.lines.find((l: { orderLineId: string }) => l.orderLineId === lineId).note).toBeNull();

    const listed = (await call('GET', '/api/editions')).json().editions as { editionId: string; handover: string; handoverAt: string | null }[];
    expect(listed.find((e) => e.editionId === editionId)).toMatchObject({ handover: page.handover, handoverAt: '2026-12-11T16:00' });
  });

  it('records the changes in the audit log with the web channel', async () => {
    const admin = client(ctx.app, ctx.admin.token);
    const { entries } = (await admin('GET', '/api/audit?limit=200')).json() as { entries: { action: string; channel: string; entityId: string | null; username: string }[] };
    const mine = entries.filter((e) => e.entityId === editionId);
    expect(mine.map((e) => e.action)).toEqual(expect.arrayContaining(['edition.create', 'edition.update', 'orderLines.set', 'orderLine.update', 'forecast.apply']));
    expect(mine.every((e) => e.channel === 'web')).toBe(true);
    expect(entries.some((e) => e.action === 'forecast.create')).toBe(true);
  });

  it('deletes a draft edition as admin', async () => {
    const admin = client(ctx.app, ctx.admin.token);
    expect((await admin('DELETE', `/api/editions/${editionId}`)).statusCode).toBe(204);
    expect((await admin('GET', `/api/editions/${editionId}`)).statusCode).toBe(404);
  });
});
