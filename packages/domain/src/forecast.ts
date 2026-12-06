// Three-level forecast: category litres → variety shares → packages. Pure and deterministic; data gaps are
// reported as `needsInput`, only contract violations (unknown ids, impossible parameters) throw.
import { computeCategoryStats, sortNewestFirst, type CategoryStats } from './forecast/stats.js';
import {
  DEFAULT_FORECAST_PARAMS,
  type ArticleInfo,
  type CategoryTrace,
  type ForecastLine,
  type ForecastParams,
  type ForecastRequest,
  type ForecastResult,
  type HistoryEdition,
  type Id,
  type LineTrace,
  type MissingInput,
  type ScalingStep,
  type ShareSource,
  type TargetSelection,
  type VarietyInfo,
} from './types.js';

/** Float noise (e.g. 6.000000001 packages) must not cost an extra package. */
const PACKAGE_TOLERANCE = 1e-9;

interface Work {
  selection: TargetSelection;
  article: ArticleInfo;
  variety: VarietyInfo;
  categoryId: Id;
  manual: boolean;
}

interface ShareEntry {
  share: number;
  source: ShareSource;
  received: { varietyId: Id; points: number; viaSubstitute: boolean }[];
  scaledForAdded: boolean;
}

function resolveParams(partial: Partial<ForecastParams> | undefined): ForecastParams {
  const params: ForecastParams = { ...DEFAULT_FORECAST_PARAMS, bufferPercentByCategory: {} };
  for (const [key, value] of Object.entries(partial ?? {})) {
    if (value !== undefined) (params as unknown as Record<string, unknown>)[key] = value;
  }
  if (!Number.isInteger(params.historyCount) || params.historyCount < 1) throw new Error('historyCount must be a positive integer');
  if (params.weights.length === 0 || params.weights.some((w) => !Number.isFinite(w) || w < 0)) {
    throw new Error('weights must be a non-empty list of non-negative numbers');
  }
  if (!Number.isFinite(params.soldOutBumpPercent) || params.soldOutBumpPercent < 0) throw new Error('soldOutBumpPercent must be >= 0');
  if (!Number.isFinite(params.demandFactor) || params.demandFactor <= 0) throw new Error('demandFactor must be > 0');
  return params;
}

function validate(request: ForecastRequest, works: Work[]): void {
  const seen = new Set<Id>();
  for (const w of works) {
    if (seen.has(w.selection.varietyId)) throw new Error(`variety ${w.selection.varietyId} is selected twice`);
    seen.add(w.selection.varietyId);
    const manual = w.selection.manualPackages;
    if (manual !== undefined && (!Number.isInteger(manual) || manual < 0)) throw new Error(`manualPackages of ${w.selection.varietyId} must be a non-negative integer`);
  }
  const knownVarieties = new Set(request.varieties.map((v) => v.id));
  for (const v of request.varieties) {
    if (v.substituteVarietyId !== null && !knownVarieties.has(v.substituteVarietyId)) {
      throw new Error(`unknown substitute variety ${v.substituteVarietyId}`);
    }
  }
  for (const edition of [...request.history, ...request.referenceHistory]) {
    for (const o of edition.observations) {
      if (!knownVarieties.has(o.varietyId)) throw new Error(`unknown variety ${o.varietyId} in edition ${edition.editionId}`);
    }
  }
}

export function forecast(request: ForecastRequest): ForecastResult {
  const params = resolveParams(request.params);
  const categoryById = new Map(request.categories.map((c) => [c.id, c]));
  const varietyById = new Map(request.varieties.map((v) => [v.id, v]));
  const articleById = new Map(request.articles.map((a) => [a.id, a]));
  const varietyCategory = new Map<Id, Id>();
  for (const v of request.varieties) {
    if (!categoryById.has(v.categoryId)) throw new Error(`unknown category ${v.categoryId}`);
    varietyCategory.set(v.id, v.categoryId);
  }

  const works: Work[] = request.target.selection.map((selection) => {
    const variety = varietyById.get(selection.varietyId);
    if (!variety) throw new Error(`unknown variety ${selection.varietyId}`);
    const article = articleById.get(selection.articleId);
    if (!article) throw new Error(`unknown article ${selection.articleId}`);
    if (article.varietyId !== variety.id) throw new Error(`article ${article.id} does not belong to variety ${variety.id}`);
    return { selection, article, variety, categoryId: variety.categoryId, manual: selection.manualPackages !== undefined };
  });
  validate(request, works);

  const basisOf = (history: HistoryEdition[]) => sortNewestFirst(history).slice(0, params.historyCount);
  const ownBasis = basisOf(request.history);
  const source: CategoryTrace['source'] = ownBasis.length > 0 ? 'event' : 'reference';
  const basis = source === 'event' ? ownBasis : basisOf(request.referenceHistory);
  const referenceBasis = basisOf(request.referenceHistory);

  const manualLine = (w: Work): ForecastLine => ({
    articleId: w.article.id,
    varietyId: w.variety.id,
    categoryId: w.categoryId,
    suggestedPackages: w.selection.manualPackages!,
    suggestedUnits: w.selection.manualPackages! * w.article.unitsPerPackage,
    trace: null,
  });

  if (basis.length === 0) {
    const allManual = works.every((w) => w.manual);
    return {
      status: allManual ? 'ok' : 'needsInput',
      lines: allManual ? works.map(manualLine) : [],
      categories: [],
      missing: allManual ? [] : [{ kind: 'noHistory' }],
      removed: [],
      params,
    };
  }

  const statsCache = (editions: HistoryEdition[]) => {
    const cache = new Map<Id, CategoryStats | null>();
    return (categoryId: Id) => {
      if (!cache.has(categoryId)) cache.set(categoryId, computeCategoryStats(editions, params.weights, params.soldOutBumpPercent, varietyCategory, categoryId));
      return cache.get(categoryId)!;
    };
  };
  const statsOf = statsCache(basis);
  const referenceStatsOf = statsCache(referenceBasis);

  const selectedIds = new Set(works.map((w) => w.variety.id));
  const forecastable = works.filter((w) => !w.manual);
  const missing: MissingInput[] = [];
  const categoryTraces: CategoryTrace[] = [];
  const shareEntries = new Map<Id, ShareEntry>();
  const categoryTargetMl = new Map<Id, number>();
  const removed: ForecastResult['removed'] = [];

  // Removed varieties are reported for every category with history, also those nothing is selected from.
  const handledCategories = new Set<Id>();
  const categoryOrder = [
    ...new Set([...forecastable.map((w) => w.categoryId), ...request.categories.map((c) => c.id)]),
  ];

  for (const categoryId of categoryOrder) {
    if (handledCategories.has(categoryId)) continue;
    handledCategories.add(categoryId);
    const stats = statsOf(categoryId);
    const members = forecastable.filter((w) => w.categoryId === categoryId);
    if (!stats) {
      if (members.length > 0) missing.push({ kind: 'categoryDemandUnknown', categoryId, varietyIds: members.map((w) => w.variety.id) });
      continue;
    }

    // --- shares -------------------------------------------------------------------------------------------
    const historyShare = stats.shares;
    const entries = new Map<Id, ShareEntry>();
    const addedShares = new Map<Id, { share: number; source: ShareSource }>();
    for (const w of members) {
      const id = w.variety.id;
      if (historyShare.has(id)) continue;
      // An explicit share from the user wins; otherwise the reference event's history; otherwise ask.
      const referenceShare = source === 'event' ? referenceStatsOf(categoryId)?.shares.get(id) : undefined;
      if (w.selection.initialSharePercent !== undefined) addedShares.set(id, { share: w.selection.initialSharePercent / 100, source: 'initial' });
      else if (referenceShare !== undefined) addedShares.set(id, { share: referenceShare, source: 'reference' });
      else missing.push({ kind: 'initialShareRequired', varietyId: id, categoryId });
    }
    const addedTotal = [...addedShares.values()].reduce((a, b) => a + b.share, 0);
    if (addedTotal > 1 + PACKAGE_TOLERANCE) throw new Error(`added varieties of category ${categoryId} take more than 100 % of it`);
    const keep = Math.max(0, 1 - addedTotal);

    const recipients = members.filter((w) => historyShare.has(w.variety.id));
    const received = new Map<Id, { varietyId: Id; points: number; viaSubstitute: boolean }[]>();
    const giveTo = (to: Id, from: Id, points: number, viaSubstitute: boolean) => {
      const list = received.get(to) ?? [];
      list.push({ varietyId: from, points, viaSubstitute });
      received.set(to, list);
    };
    for (const variety of request.varieties) {
      if (variety.categoryId !== categoryId || selectedIds.has(variety.id)) continue;
      const share = historyShare.get(variety.id);
      if (share === undefined || share <= 0) continue;
      const substitute = members.find((w) => w.variety.id === variety.substituteVarietyId);
      const toVarietyIds: Id[] = [];
      if (substitute) {
        const points = share * variety.substituteFactor;
        if (points > 0) {
          giveTo(substitute.variety.id, variety.id, points, true);
          toVarietyIds.push(substitute.variety.id);
        }
      } else {
        const total = recipients.reduce((a, w) => a + historyShare.get(w.variety.id)!, 0);
        if (total > 0) {
          for (const w of recipients) {
            const own = historyShare.get(w.variety.id)!;
            if (own <= 0) continue;
            giveTo(w.variety.id, variety.id, share * (own / total), false);
            toVarietyIds.push(w.variety.id);
          }
        }
      }
      removed.push({ varietyId: variety.id, sharePercent: share * 100, toVarietyIds });
    }

    for (const w of members) {
      const id = w.variety.id;
      const added = addedShares.get(id);
      const receivedFrom = (received.get(id) ?? []).map((r) => ({ ...r, points: r.points * keep }));
      const receivedTotal = receivedFrom.reduce((a, r) => a + r.points, 0);
      if (added) {
        entries.set(id, { share: added.share + receivedTotal, source: added.source, received: receivedFrom, scaledForAdded: false });
      } else if (historyShare.has(id)) {
        entries.set(id, {
          share: (historyShare.get(id)! * keep) + receivedTotal,
          source: receivedFrom.length > 0 ? 'redistributed' : 'history',
          received: receivedFrom,
          scaledForAdded: addedShares.size > 0,
        });
      }
    }
    for (const [id, entry] of entries) shareEntries.set(id, entry);

    if (members.length === 0) continue;

    // --- category demand ----------------------------------------------------------------------------------
    const perHead =
      request.target.headcount !== null && request.target.headcount > 0 &&
      stats.used.every((u) => u.edition.headcount !== null && u.edition.headcount > 0);
    const valueOf = (u: (typeof stats.used)[number]) => (perHead ? u.ml / u.edition.headcount! : u.ml);
    const newest = stats.used[0]!;
    const mean = stats.used.reduce((acc, u) => acc + u.weight * valueOf(u), 0);
    const latest = valueOf(newest);
    const floored = params.floorAtLatest && latest > mean;
    const baseValue = params.floorAtLatest ? Math.max(mean, latest) : mean;
    const toMl = perHead ? newest.edition.headcount! : 1;
    const baseMl = baseValue * toMl;

    const scaling: ScalingStep[] = [];
    let scaledMl = baseMl;
    if (perHead) {
      const from = newest.edition.headcount!;
      const to = request.target.headcount!;
      const factor = to / from;
      scaling.push({ kind: source === 'reference' ? 'referenceHeadcount' : 'headcount', fromHeadcount: from, toHeadcount: to, factor });
      scaledMl *= factor;
    }
    if (params.demandFactor !== 1) {
      scaling.push({ kind: 'demandFactor', factor: params.demandFactor });
      scaledMl *= params.demandFactor;
    }
    const bufferPercent = params.bufferPercentByCategory[categoryId] ?? categoryById.get(categoryId)!.bufferPercent;
    const targetMl = scaledMl * (1 + bufferPercent / 100);
    categoryTargetMl.set(categoryId, targetMl);
    categoryTraces.push({
      categoryId,
      source,
      years: stats.used.map((u) => ({ year: u.edition.year, weight: u.weight, ml: u.ml, soldOut: u.soldOut })),
      weightedMeanMl: mean * toMl,
      flooredAtLatest: floored,
      perHead,
      baseMl,
      scaling,
      scaledMl,
      bufferPercent,
      targetMl,
    });
  }

  // Report removed varieties in assortment order, independent of the category loop order.
  const order = new Map(request.varieties.map((v, i) => [v.id, i]));
  removed.sort((a, b) => order.get(a.varietyId)! - order.get(b.varietyId)!);

  if (missing.length > 0) return { status: 'needsInput', lines: [], categories: categoryTraces, missing, removed, params };

  const lines = works.map((w): ForecastLine => {
    if (w.manual) return manualLine(w);
    const entry = shareEntries.get(w.variety.id)!;
    const lineMl = categoryTargetMl.get(w.categoryId)! * entry.share;
    const packageMl = w.article.volumeMl * w.article.unitsPerPackage;
    const exact = lineMl / packageMl;
    const rounded = Math.ceil(exact - PACKAGE_TOLERANCE);
    const packages = Math.max(1, rounded);
    const trace: LineTrace = {
      sharePercent: entry.share * 100,
      shareSource: entry.source,
      receivedFrom: entry.received.map((r) => ({ varietyId: r.varietyId, sharePercentPoints: r.points * 100, viaSubstitute: r.viaSubstitute })),
      scaledForAdded: entry.scaledForAdded,
      targetMl: lineMl,
      packageMl,
      exactPackages: exact,
      minimumApplied: rounded < 1,
    };
    return {
      articleId: w.article.id,
      varietyId: w.variety.id,
      categoryId: w.categoryId,
      suggestedPackages: packages,
      suggestedUnits: packages * w.article.unitsPerPackage,
      trace,
    };
  });

  return { status: 'ok', lines, categories: categoryTraces, missing: [], removed, params };
}
