/**
 * Small synthetic assortment for the forecast rule tests: round numbers so every expectation can be computed by
 * hand. (The realistic data lives in club.ts and is used by the sanity test.)
 *
 * c1 "Beer": v1 v2 v3 (+ v4 as a variety that is new), 10 l crates (1000 ml × 10), buffer 0
 * c2 "Soft": w1, w2, 10 l crates, buffer 0
 * c3 "Wine": x1, sold by the bottle (1000 ml × 1), buffer 0
 */
import type { ArticleInfo, CategoryInfo, ForecastRequest, HistoryEdition, Id, TargetSelection, VarietyInfo } from '../../src/types.js';

export const categories: CategoryInfo[] = [
  { id: 'c1', name: 'Beer', bufferPercent: 0 },
  { id: 'c2', name: 'Soft', bufferPercent: 0 },
  { id: 'c3', name: 'Wine', bufferPercent: 0 },
];

const variety = (id: Id, categoryId: Id, extra: Partial<VarietyInfo> = {}): VarietyInfo => ({
  id,
  categoryId,
  name: id.toUpperCase(),
  substituteVarietyId: null,
  substituteFactor: 1,
  active: true,
  ...extra,
});

export const varieties: VarietyInfo[] = [
  variety('v1', 'c1'),
  variety('v2', 'c1'),
  variety('v3', 'c1'),
  variety('v4', 'c1'),
  variety('w1', 'c2'),
  variety('w2', 'c2'),
  variety('x1', 'c3'),
];

const article = (varietyId: Id, volumeMl = 1000, unitsPerPackage = 10): ArticleInfo => ({
  id: `a-${varietyId}`,
  supplierId: 's1',
  varietyId,
  supplierArticleNo: null,
  name: `Article ${varietyId}`,
  volumeMl,
  unitsPerPackage,
  packageLabel: null,
  active: true,
});

export const articles: ArticleInfo[] = [
  article('v1'),
  article('v2'),
  article('v3'),
  article('v4'),
  article('w1'),
  article('w2'),
  article('x1', 1000, 1),
];

/** Consumption per variety in ml, or `[ml, true]` for a sold-out observation. */
export type Obs = Record<Id, number | [number, boolean]>;

export function edition(year: number, obs: Obs, headcount: number | null = null, eventDate: string | null = null): HistoryEdition {
  return {
    editionId: `ed-${year}${eventDate ?? ''}`,
    eventId: 'ev',
    year,
    eventDate,
    headcount,
    observations: Object.entries(obs).map(([varietyId, value]) => ({
      varietyId,
      consumedMl: Array.isArray(value) ? value[0] : value,
      soldOut: Array.isArray(value) ? value[1] : false,
    })),
  };
}

export const select = (...varietyIds: Id[]): TargetSelection[] => varietyIds.map((id) => ({ varietyId: id, articleId: `a-${id}` }));

export function request(overrides: Partial<ForecastRequest> & { selection?: TargetSelection[]; headcount?: number | null } = {}): ForecastRequest {
  const { selection, headcount, ...rest } = overrides;
  return {
    categories,
    varieties,
    articles,
    history: [],
    referenceHistory: [],
    target: { headcount: headcount ?? null, selection: selection ?? select('v1') },
    ...rest,
  };
}

/** A copy of the assortment with changed varieties (e.g. a substitute). */
export function withVarieties(changes: Record<Id, Partial<VarietyInfo>>): VarietyInfo[] {
  return varieties.map((v) => ({ ...v, ...changes[v.id] }));
}
