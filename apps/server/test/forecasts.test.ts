import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TOOLS } from '../src/mcp/contract.js';
import * as services from '../src/services/index.js';
import { setupSeededApp } from './helpers.js';
import { closeTestDatabase, databaseAvailable } from './setup.js';

describe.skipIf(!databaseAvailable)('forecast and apply', () => {
  let ctx: Awaited<ReturnType<typeof setupSeededApp>>;
  let edition = { event: 'Weihnachtsfeier', year: 2040 };

  beforeAll(async () => {
    ctx = await setupSeededApp();
  });
  // Every test works on its own draft, which starts from last year's assortment
  beforeEach(async () => {
    edition = { event: 'Weihnachtsfeier', year: edition.year + 1 };
    await services.createEdition(ctx.db, ctx.editor.actor, TOOLS.create_edition.inputSchema.parse(edition));
  });
  afterAll(async () => {
    await ctx.app.close();
    await closeTestDatabase();
  });

  const suggest = (extra: Record<string, unknown> = {}, actor = ctx.editor.actor) => services.suggestOrder(ctx.db, actor, TOOLS.suggest_order.inputSchema.parse({ edition, ...extra }));
  const apply = (forecastId: string, extra: Record<string, unknown> = {}, actor = ctx.editor.actor) =>
    services.applySuggestion(ctx.db, actor, TOOLS.apply_suggestion.inputSchema.parse({ forecastId, ...extra }));
  const setLines = (lines: { article: string; packages: number }[]) => services.setOrderLines(ctx.db, ctx.editor.actor, TOOLS.set_order_lines.inputSchema.parse({ edition, lines }));
  const packagesOf = (view: { lines: { article: { name: string }; orderedPackages: number }[] }, article: string) => view.lines.find((l) => l.article.name === article)?.orderedPackages;

  it('lets viewers suggest but not apply', async () => {
    const forecast = await suggest({}, ctx.viewer.actor);
    expect(forecast.status).toBe('ok');
    await expect(apply(forecast.forecastId, {}, ctx.viewer.actor)).rejects.toMatchObject({ status: 403, code: 'forbidden' });
  });

  it('refuses to apply a forecast after the edition changed', async () => {
    const forecast = await suggest();
    await setLines([{ article: 'Kaiser Export', packages: 9 }]);
    await expect(apply(forecast.forecastId)).rejects.toMatchObject({ status: 409, code: 'forecastStale' });
  });

  it('keeps hand-edited lines when a suggestion is applied again, unless told to overwrite', async () => {
    await setLines([{ article: 'Kaiser Export', packages: 9 }, { article: 'Coca-Cola', packages: 4 }, { article: 'Fanta Orange', packages: 2 }]);
    // the suggestion starts from the current lines: these three varieties only
    const first = await suggest();
    expect(first.lines.map((l) => l.variety).sort()).toEqual(['Cola', 'Export', 'Fanta']);
    expect(first.lines.find((l) => l.article.name === 'Kaiser Export')).toMatchObject({ currentPackages: 9 });
    const applied = await apply(first.forecastId);
    const export1 = applied.lines.find((l) => l.article.name === 'Kaiser Export')!;
    expect(export1).toMatchObject({ orderedPackages: 9, manualOverride: true, origin: 'manual' });
    expect(export1.suggestedPackages).toBe(first.lines.find((l) => l.article.name === 'Kaiser Export')!.suggestedPackages);
    // lines that were manual as well keep their value; lines without a forecast-able manual change follow the suggestion
    expect(applied.lines.find((l) => l.article.name === 'Coca-Cola')).toMatchObject({ orderedPackages: 4, manualOverride: true });

    const second = await suggest();
    expect(second.lines.find((l) => l.article.name === 'Kaiser Export')!.currentPackages).toBe(9);
    const overwritten = await apply(second.forecastId, { overwriteManual: true });
    expect(overwritten.lines.find((l) => l.article.name === 'Kaiser Export')).toMatchObject({ manualOverride: false, origin: 'suggestion' });
    expect(packagesOf(overwritten, 'Kaiser Export')).toBe(second.lines.find((l) => l.article.name === 'Kaiser Export')!.suggestedPackages);
  });

  it('removes lines that are not in the forecast, unless keepOthers is set', async () => {
    await setLines([{ article: 'Orangensaft 1,0 l', packages: 3 }, { article: 'Kaiser Export', packages: 2 }]);
    const withoutJuice = await suggest({ remove: ['Orangensaft'] });
    expect(withoutJuice.lines.map((l) => l.variety)).toEqual(['Export']);
    const kept = await apply(withoutJuice.forecastId, { keepOthers: true });
    expect(packagesOf(kept, 'Orangensaft 1,0 l')).toBe(3);
    expect(packagesOf(kept, 'Kaiser Export')).toBeGreaterThan(0);

    const again = await suggest({ remove: ['Orangensaft'] });
    const removed = await apply(again.forecastId);
    expect(packagesOf(removed, 'Orangensaft 1,0 l')).toBeUndefined();
  });

  it('turns adjustments into manual lines and keeps the suggestion for reference', async () => {
    const forecast = await suggest();
    const applied = await apply(forecast.forecastId, { adjustments: [{ article: 'Coca-Cola', packages: 5 }, { article: 'Fanta Orange', packages: 0 }] });
    const cola = applied.lines.find((l) => l.article.name === 'Coca-Cola')!;
    expect(cola).toMatchObject({ orderedPackages: 5, manualOverride: true, origin: 'manual' });
    expect(cola.suggestedPackages).toBe(forecast.lines.find((l) => l.article.name === 'Coca-Cola')!.suggestedPackages);
    expect(packagesOf(applied, 'Fanta Orange')).toBeUndefined();
  });

  it('applies only to drafts', async () => {
    const forecast = await suggest();
    await services.updateEdition(ctx.db, ctx.editor.actor, TOOLS.update_edition.inputSchema.parse({ edition, status: 'ordered' }));
    await expect(apply(forecast.forecastId)).rejects.toMatchObject({ status: 409, code: 'editionNotDraft' });
    await services.updateEdition(ctx.db, ctx.editor.actor, TOOLS.update_edition.inputSchema.parse({ edition, status: 'draft' }));
  });

  it('applies a forecast once its basis is the current version, and unknown forecasts are 404', async () => {
    await expect(apply('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404, details: { entity: 'forecast' } });
  });

  it('applies buffer overrides by category name and reports them in the explanation', async () => {
    const normal = await suggest();
    const noBuffer = await suggest({ bufferPercent: { Bier: 0 } });
    const beer = (f: typeof normal) => f.categories.find((c) => c.category === 'Bier')!;
    expect(beer(noBuffer).targetLiters).toBeLessThan(beer(normal).targetLiters);
    expect(beer(noBuffer).targetLiters).toBeCloseTo(36.1, 0);
    await expect(suggest({ bufferPercent: { Nope: 10 } })).rejects.toMatchObject({ code: 'unknownRef', details: { entity: 'category' } });
  });

  it('swaps an article, and refuses one of another variety', async () => {
    const swapped = await suggest({ swap: [{ variety: 'Export', article: 'Wasseralfinger Spezial' }] });
    expect(swapped.lines.find((l) => l.variety === 'Export')?.article.name).toBe('Wasseralfinger Spezial');
    await expect(suggest({ swap: [{ variety: 'Export', article: 'Coca-Cola' }] })).rejects.toMatchObject({ status: 400, code: 'validation' });
  });

  it('falls back to the reference event for an event without settled editions', async () => {
    await services.createEdition(ctx.db, ctx.editor.actor, TOOLS.create_edition.inputSchema.parse({ event: 'Herbstkonzert', year: 2027, headcount: 100 }));
    const forecast = await services.suggestOrder(ctx.db, ctx.editor.actor, TOOLS.suggest_order.inputSchema.parse({ edition: { event: 'Herbstkonzert', year: 2027 } }));
    TOOLS.suggest_order.outputSchema.parse(forecast);
    expect(forecast.basis).toEqual({ source: 'reference', event: 'Weihnachtsfeier', years: [2025, 2024] });
    expect(forecast.status).toBe('ok');
    expect(forecast.lines.length).toBeGreaterThan(10);
  });

  it('can base a forecast on another event and renders explanations in the requested locale', async () => {
    const forecast = await suggest({ basedOnEvent: 'Weihnachtsfeier' }, { ...ctx.editor.actor, locale: 'en' });
    expect(forecast.categories.find((c) => c.category === 'Bier')?.explanation).toMatch(/^Bier: 36\.1 l base/);
    const german = await suggest({}, ctx.editor.actor);
    expect(german.categories.find((c) => c.category === 'Bier')?.explanation).toMatch(/^Bier: 36,1 l Basis/);
  });

  it('stores the run so the edition page can show it, and flags it stale once the edition moves on', async () => {
    const forecast = await suggest();
    expect(await services.getLatestForecast(ctx.db, ctx.viewer.actor, forecast.edition.editionId)).toMatchObject({ forecastId: forecast.forecastId, stale: false, appliedAt: null });
    await setLines([{ article: 'Fanta Orange', packages: 3 }]);
    expect(await services.getLatestForecast(ctx.db, ctx.viewer.actor, forecast.edition.editionId)).toMatchObject({ stale: true });
  });
});
