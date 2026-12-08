import type { ForecastParams, ForecastRequest, ForecastResult, HistoryEdition, Id, TargetSelection } from '@crate-planner/domain';
import { describeCategoryTrace, describeForecastLine, forecast, toHistoryEdition } from '@crate-planner/domain';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import type { z } from 'zod';
import type { Actor } from '../auth/context.js';
import type { Executor } from '../db/client.js';
import { articles, editions, events, forecasts, orderLines } from '../db/schema.js';
import { ApiError, conflict, notFound } from '../errors.js';
import { translator } from '../i18n.js';
import type { TOOLS } from '../mcp/contract.js';
import { writeAudit } from './audit.js';
import { articleInfos, categoryInfos, labelOf, loadCatalog, need, varietyInfos, type Catalog } from './catalog.js';
import { bumpVersion, lockEdition } from './editions.js';
import { resolveEdition, resolveRef } from './refs.js';
import { actorUserId, assertRole, inTransaction, validationError } from './support.js';
import { editionSummaryOf, loadEditionView } from './views.js';

type Input<T extends keyof typeof TOOLS> = z.output<(typeof TOOLS)[T]['inputSchema']>;
type ForecastRow = typeof forecasts.$inferSelect;

type StoredInput = ForecastRow['input'];

/**
 * Digest of what a forecast depends on in the edition: its order lines (article, packages, manual flag), headcount and supplier.
 * Notes, dates or contacts do not change it, so editing those leaves a stored forecast valid.
 */
async function editionFingerprint(db: Executor, edition: typeof editions.$inferSelect): Promise<string> {
  const lines = await db.select().from(orderLines).where(eq(orderLines.editionId, edition.id));
  const canonical = lines
    .map((l) => [l.articleId, l.orderedPackages, l.manualOverride] as const)
    .sort((a, b) => a[0].localeCompare(b[0]));
  return createHash('sha256').update(JSON.stringify({ lines: canonical, headcount: edition.headcount, supplierId: edition.supplierId })).digest('hex');
}

/** Stored forecasts without a fingerprint (older rows) fall back to "the edition version moved". */
async function isStale(db: Executor, stored: StoredInput, edition: typeof editions.$inferSelect): Promise<boolean> {
  if (stored.inputFingerprint === undefined) return stored.editionVersion !== edition.version;
  return stored.inputFingerprint !== (await editionFingerprint(db, edition));
}

const newestFirst = (a: { year: number; eventDate: string | null }, b: { year: number; eventDate: string | null }) =>
  b.year - a.year || (b.eventDate ?? '').localeCompare(a.eventDate ?? '');

interface SettledEdition {
  row: typeof editions.$inferSelect;
  lines: (typeof orderLines.$inferSelect)[];
}

async function settledEditionsOf(db: Executor, eventId: string, exceptEditionId: string): Promise<SettledEdition[]> {
  const rows = await db
    .select()
    .from(editions)
    .where(and(eq(editions.eventId, eventId), eq(editions.status, 'settled'), ne(editions.id, exceptEditionId)));
  rows.sort(newestFirst);
  const lines = rows.length ? await db.select().from(orderLines).where(inArray(orderLines.editionId, rows.map((r) => r.id))) : [];
  return rows.map((row) => ({ row, lines: lines.filter((l) => l.editionId === row.id) }));
}

const toHistory = (e: SettledEdition, catalog: Catalog): HistoryEdition =>
  toHistoryEdition(
    { editionId: e.row.id, eventId: e.row.eventId, year: e.row.year, eventDate: e.row.eventDate, headcount: e.row.headcount },
    e.lines.map((l) => ({ articleId: l.articleId, consumedUnits: l.consumedUnits, soldOut: l.soldOut })),
    articleInfos(catalog),
  );

/** One article per variety: the one with the most packages ordered (then most consumed). */
function selectionFromLines(lines: (typeof orderLines.$inferSelect)[], catalog: Catalog, keepEmpty: boolean): TargetSelection[] {
  const best = new Map<Id, (typeof lines)[number]>();
  for (const line of lines) {
    if (!keepEmpty && line.orderedPackages === 0) continue;
    const varietyId = need(catalog.articles, line.articleId, 'article').varietyId;
    const current = best.get(varietyId);
    if (!current || line.orderedPackages > current.orderedPackages || (line.orderedPackages === current.orderedPackages && (line.consumedUnits ?? 0) > (current.consumedUnits ?? 0))) {
      best.set(varietyId, line);
    }
  }
  return [...best.entries()].map(([varietyId, line]) => ({ varietyId, articleId: line.articleId }));
}

/** The article to order for a variety nobody named an article for: last used, else any active one, of the supplier. */
async function defaultArticle(db: Executor, clubId: string, varietyId: string, supplierId: string, varietyName: string) {
  const [lastUsed] = await db
    .select({ articleId: orderLines.articleId })
    .from(orderLines)
    .innerJoin(articles, eq(articles.id, orderLines.articleId))
    .innerJoin(editions, eq(editions.id, orderLines.editionId))
    .where(and(eq(articles.varietyId, varietyId), eq(articles.supplierId, supplierId), eq(articles.active, true), eq(editions.clubId, clubId)))
    .orderBy(desc(editions.year), desc(editions.eventDate), desc(orderLines.createdAt))
    .limit(1);
  if (lastUsed) return lastUsed.articleId;
  const [any] = await db
    .select({ id: articles.id })
    .from(articles)
    .where(and(eq(articles.varietyId, varietyId), eq(articles.supplierId, supplierId), eq(articles.active, true)))
    .orderBy(articles.name)
    .limit(1);
  if (!any) throw new ApiError(400, 'unknownRef', { entity: 'article', ref: varietyName });
  return any.id;
}

/** `suggest_order`: runs the forecast, stores it with the edition version and returns it rendered for the actor's locale. */
export async function suggestOrder(db: Executor, actor: Actor, input: Input<'suggest_order'>) {
  assertRole(actor, 'viewer');
  const edition = await resolveEdition(db, actor.clubId, input.edition);
  const catalog = await loadCatalog(db, actor.clubId);
  const [event] = await db.select().from(events).where(eq(events.id, edition.eventId)).limit(1);
  const basisEvent = input.basedOnEvent ? await resolveRef(db, actor.clubId, 'event', input.basedOnEvent) : event!;

  const own = await settledEditionsOf(db, basisEvent.id, edition.id);
  const reference = basisEvent.referenceEventId ? await settledEditionsOf(db, basisEvent.referenceEventId, edition.id) : [];

  // Starting assortment: what the edition orders now, else what the latest comparable edition ordered.
  const currentLines = await db.select().from(orderLines).where(eq(orderLines.editionId, edition.id));
  let selection = selectionFromLines(currentLines, catalog, false);
  if (selection.length === 0) {
    const template = [...own, ...reference].find((e) => e.lines.length > 0);
    selection = template ? selectionFromLines(template.lines, catalog, true) : [];
  }

  const byVariety = new Map(selection.map((s) => [s.varietyId, s]));
  for (const ref of input.remove) byVariety.delete((await resolveRef(db, actor.clubId, 'variety', ref)).id);
  for (const swap of input.swap) {
    const variety = await resolveRef(db, actor.clubId, 'variety', swap.variety);
    const article = await resolveRef(db, actor.clubId, 'article', swap.article);
    if (article.varietyId !== variety.id) throw validationError('swap', `${article.name} is not an article of ${variety.name}`);
    byVariety.set(variety.id, { ...byVariety.get(variety.id), varietyId: variety.id, articleId: article.id });
  }
  for (const add of input.add) {
    const variety = await resolveRef(db, actor.clubId, 'variety', add.variety);
    let articleId: string;
    if (add.article) {
      const article = await resolveRef(db, actor.clubId, 'article', add.article);
      if (article.varietyId !== variety.id) throw validationError('add', `${article.name} is not an article of ${variety.name}`);
      articleId = article.id;
    } else {
      articleId = await defaultArticle(db, actor.clubId, variety.id, edition.supplierId, variety.name);
    }
    byVariety.set(variety.id, {
      varietyId: variety.id,
      articleId,
      ...(add.initialSharePercent !== undefined && { initialSharePercent: add.initialSharePercent }),
      ...(add.manualPackages !== undefined && { manualPackages: add.manualPackages }),
    });
  }

  const bufferPercentByCategory: Record<Id, number> = {};
  for (const [ref, percent] of Object.entries(input.bufferPercent ?? {})) {
    bufferPercentByCategory[(await resolveRef(db, actor.clubId, 'category', ref)).id] = percent;
  }
  const params: Partial<ForecastParams> = {
    bufferPercentByCategory,
    ...(input.demandFactor !== undefined && { demandFactor: input.demandFactor }),
    ...(input.historyCount !== undefined && { historyCount: input.historyCount }),
  };
  const headcount = input.headcount !== undefined ? input.headcount : edition.headcount;
  const request: ForecastRequest = {
    categories: categoryInfos(catalog),
    varieties: varietyInfos(catalog),
    articles: articleInfos(catalog),
    history: own.map((e) => toHistory(e, catalog)),
    referenceHistory: reference.map((e) => toHistory(e, catalog)),
    target: { headcount, selection: [...byVariety.values()] },
    params,
  };
  const result = forecast(request);

  // Which editions the engine used: the newest `historyCount` of the own history, else of the reference event's.
  const historyCount = result.params.historyCount;
  const source = own.length > 0 ? 'event' : 'reference';
  const used = (source === 'event' ? own : reference).slice(0, historyCount);
  const stored: StoredInput = {
    headcount,
    selection: request.target.selection,
    historyEditionIds: source === 'event' ? used.map((e) => e.row.id) : [],
    referenceEditionIds: source === 'reference' ? used.map((e) => e.row.id) : [],
    editionVersion: edition.version,
    inputFingerprint: await editionFingerprint(db, edition),
    basis: {
      source,
      eventId: source === 'event' || !basisEvent.referenceEventId ? basisEvent.id : basisEvent.referenceEventId,
      years: used.map((e) => e.row.year),
    },
  };

  const row = await inTransaction(db, async (tx) => {
    const [created] = await tx
      .insert(forecasts)
      .values({ editionId: edition.id, params: result.params, input: stored, result, createdBy: actorUserId(actor) })
      .returning();
    await writeAudit(tx, actor, 'forecast.create', created!.id, { editionId: edition.id, status: result.status });
    return created!;
  });
  return forecastView(db, actor, row, catalog);
}

/** The `suggest_order` output for a stored forecast, rendered in the actor's locale. */
export async function forecastView(db: Executor, actor: Actor, row: ForecastRow, catalogIn?: Catalog) {
  const catalog = catalogIn ?? (await loadCatalog(db, actor.clubId));
  const t = translator(actor.locale);
  const stored = row.input as StoredInput;
  const result: ForecastResult = row.result;

  const [edition] = await db.select().from(editions).where(eq(editions.id, row.editionId)).limit(1);
  if (!edition) throw notFound('edition');
  const [event] = await db.select({ name: events.name }).from(events).where(eq(events.id, edition.eventId)).limit(1);
  const [basisEvent] = await db.select({ name: events.name }).from(events).where(eq(events.id, stored.basis.eventId)).limit(1);
  const current = new Map((await db.select().from(orderLines).where(eq(orderLines.editionId, edition.id))).map((l) => [l.articleId, l.orderedPackages]));

  const varietyName = (id: string) => need(catalog.varieties, id, 'variety').name;
  const categoryName = (id: string) => need(catalog.categories, id, 'category').name;

  return {
    forecastId: row.id,
    edition: editionSummaryOf(edition, event!.name),
    status: result.status,
    basis: { source: stored.basis.source, event: basisEvent?.name ?? event!.name, years: stored.basis.years },
    categories: result.categories.map((trace) => ({
      category: categoryName(trace.categoryId),
      targetLiters: trace.targetMl / 1000,
      explanation: describeCategoryTrace(trace, { category: categoryName(trace.categoryId) }, t, actor.locale),
    })),
    lines: result.lines.map((line) => {
      const article = need(catalog.articles, line.articleId, 'article');
      const label = labelOf(article, actor.locale);
      return {
        article: { id: article.id, name: article.name },
        variety: varietyName(line.varietyId),
        category: categoryName(line.categoryId),
        packageLabel: label,
        unitsPerPackage: article.unitsPerPackage,
        suggestedPackages: line.suggestedPackages,
        currentPackages: current.get(line.articleId) ?? null,
        explanation: describeForecastLine(line, { variety: varietyName(line.varietyId), article: article.name, packageLabel: label }, t, actor.locale),
      };
    }),
    removed: result.removed.map((r) => ({ variety: varietyName(r.varietyId), sharePercent: r.sharePercent, movedTo: r.toVarietyIds.map(varietyName) })),
    missing: result.missing.map((m) => {
      if (m.kind === 'initialShareRequired') {
        return { kind: m.kind, category: categoryName(m.categoryId), varieties: [varietyName(m.varietyId)], question: t('forecast.missing.initialShareRequired', { variety: varietyName(m.varietyId) }) };
      }
      if (m.kind === 'categoryDemandUnknown') {
        return { kind: m.kind, category: categoryName(m.categoryId), varieties: m.varietyIds.map(varietyName), question: t('forecast.missing.categoryDemandUnknown', { category: categoryName(m.categoryId) }) };
      }
      return { kind: m.kind, category: null, varieties: [], question: t('forecast.missing.noHistory') };
    }),
  };
}

/** REST edition page: the newest forecast with its rendered explanations, and whether the edition moved on since. */
export async function getLatestForecast(db: Executor, actor: Actor, editionId: string) {
  const edition = await resolveEdition(db, actor.clubId, { editionId });
  const [row] = await db.select().from(forecasts).where(eq(forecasts.editionId, edition.id)).orderBy(desc(forecasts.createdAt)).limit(1);
  if (!row) return null;
  return {
    ...(await forecastView(db, actor, row)),
    createdAt: row.createdAt,
    appliedAt: row.appliedAt,
    stale: await isStale(db, row.input as StoredInput, edition),
  };
}

/** `apply_suggestion`: writes a forecast into the order lines of a draft edition. */
export async function applySuggestion(db: Executor, actor: Actor, input: Input<'apply_suggestion'>) {
  assertRole(actor, 'editor');
  const [row] = await db
    .select({ forecast: forecasts })
    .from(forecasts)
    .innerJoin(editions, eq(editions.id, forecasts.editionId))
    .where(and(eq(forecasts.id, input.forecastId), eq(editions.clubId, actor.clubId)))
    .limit(1);
  if (!row) throw notFound('forecast');
  const stored = row.forecast.input as StoredInput;
  const result = row.forecast.result;
  if (result.status === 'needsInput') throw validationError('forecastId', 'the forecast needs more input and cannot be applied', 'needsInput');

  const adjustments = new Map<string, number>();
  for (const adjustment of input.adjustments) adjustments.set((await resolveRef(db, actor.clubId, 'article', adjustment.article)).id, adjustment.packages);

  await inTransaction(db, async (tx) => {
    const edition = await lockEdition(tx, actor.clubId, row.forecast.editionId);
    if (edition.status === 'settled') throw conflict('editionSettled');
    if (edition.status !== 'draft') throw conflict('editionNotDraft');
    if (await isStale(tx, stored, edition)) throw conflict('forecastStale', { currentVersion: edition.version, forecastVersion: stored.editionVersion });

    const existing = await tx.select().from(orderLines).where(eq(orderLines.editionId, edition.id));
    const byArticle = new Map(existing.map((l) => [l.articleId, l]));
    const forecastArticles = new Set(result.lines.map((l) => l.articleId));

    for (const line of result.lines) {
      const current = byArticle.get(line.articleId);
      const adjusted = adjustments.get(line.articleId);
      if (adjusted !== undefined) continue; // written below as a manual line, keeping this suggestion for reference
      if (!current) {
        await tx.insert(orderLines).values({ editionId: edition.id, articleId: line.articleId, suggestedPackages: line.suggestedPackages, orderedPackages: line.suggestedPackages, origin: 'suggestion' });
      } else if (current.manualOverride && !input.overwriteManual) {
        await tx.update(orderLines).set({ suggestedPackages: line.suggestedPackages }).where(eq(orderLines.id, current.id));
      } else {
        await tx
          .update(orderLines)
          .set({ suggestedPackages: line.suggestedPackages, orderedPackages: line.suggestedPackages, origin: 'suggestion', manualOverride: false })
          .where(eq(orderLines.id, current.id));
      }
    }
    if (!input.keepOthers) {
      for (const line of existing) {
        if (!forecastArticles.has(line.articleId) && !adjustments.has(line.articleId)) await tx.delete(orderLines).where(eq(orderLines.id, line.id));
      }
    }
    for (const [articleId, packages] of adjustments) {
      const current = byArticle.get(articleId);
      const suggested = result.lines.find((l) => l.articleId === articleId)?.suggestedPackages;
      if (packages === 0) {
        if (current) await tx.delete(orderLines).where(eq(orderLines.id, current.id));
      } else if (current) {
        await tx
          .update(orderLines)
          .set({ orderedPackages: packages, manualOverride: true, origin: 'manual', ...(suggested !== undefined && { suggestedPackages: suggested }) })
          .where(eq(orderLines.id, current.id));
      } else {
        await tx.insert(orderLines).values({ editionId: edition.id, articleId, orderedPackages: packages, suggestedPackages: suggested ?? null, manualOverride: true, origin: 'manual' });
      }
    }

    await tx.update(forecasts).set({ appliedAt: new Date() }).where(eq(forecasts.id, row.forecast.id));
    await bumpVersion(tx, edition);
    await writeAudit(tx, actor, 'forecast.apply', edition.id, {
      forecastId: row.forecast.id,
      overwriteManual: input.overwriteManual,
      keepOthers: input.keepOthers,
      adjustments: adjustments.size,
    });
  });
  return loadEditionView(db, actor, row.forecast.editionId);
}
