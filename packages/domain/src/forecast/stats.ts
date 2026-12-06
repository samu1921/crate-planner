// Per-category statistics over a basis of past editions: weighted demand and variety shares.
import type { HistoryEdition, Id } from '../types.js';

/** Newest first: year desc, then event date desc (missing date last), then edition id so the order is total. */
export function sortNewestFirst<T extends Pick<HistoryEdition, 'year' | 'eventDate' | 'editionId'>>(editions: readonly T[]): T[] {
  return [...editions].sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    const da = a.eventDate ?? '';
    const db = b.eventDate ?? '';
    if (da !== db) return da < db ? 1 : -1;
    return a.editionId < b.editionId ? -1 : a.editionId > b.editionId ? 1 : 0;
  });
}

export interface VarietyValue {
  /** Millilitres, already raised for sold-out observations. */
  ml: number;
  soldOut: boolean;
}

/** Observations of one edition grouped by variety (duplicate observations of a variety are summed). */
export function observeEdition(edition: HistoryEdition, soldOutBumpPercent: number): Map<Id, VarietyValue> {
  const result = new Map<Id, VarietyValue>();
  for (const observation of edition.observations) {
    const ml = observation.soldOut ? observation.consumedMl * (1 + soldOutBumpPercent / 100) : observation.consumedMl;
    const existing = result.get(observation.varietyId);
    result.set(observation.varietyId, {
      ml: (existing?.ml ?? 0) + ml,
      soldOut: (existing?.soldOut ?? false) || observation.soldOut,
    });
  }
  return result;
}

export interface UsedEdition {
  edition: HistoryEdition;
  /** Renormalised over the editions in which the category has an observation (sums to 1). */
  weight: number;
  /** Category total in millilitres (sold-out bump included). */
  ml: number;
  /** Any variety of the category was sold out in this edition. */
  soldOut: boolean;
  byVariety: Map<Id, VarietyValue>;
}

export interface CategoryStats {
  /** Newest first. */
  used: UsedEdition[];
  /** Weighted share (fraction of the category) per variety that has an observation in a used edition. */
  shares: Map<Id, number>;
}

/**
 * `basis` is sorted newest first; the edition at index i carries `weights[i]` (the last weight when there are
 * fewer weights than editions). Editions without any observation of the category are skipped, so a gap does not
 * shift the weights of the others. Returns null when no edition has an observation.
 */
export function computeCategoryStats(
  basis: readonly HistoryEdition[],
  weights: readonly number[],
  soldOutBumpPercent: number,
  varietyCategory: ReadonlyMap<Id, Id>,
  categoryId: Id,
): CategoryStats | null {
  const raw: Omit<UsedEdition, 'weight'>[] = [];
  const rawWeights: number[] = [];
  basis.forEach((edition, index) => {
    const byVariety = new Map<Id, VarietyValue>();
    for (const [varietyId, value] of observeEdition(edition, soldOutBumpPercent)) {
      if (varietyCategory.get(varietyId) === categoryId) byVariety.set(varietyId, value);
    }
    if (byVariety.size === 0) return;
    let ml = 0;
    let soldOut = false;
    for (const value of byVariety.values()) {
      ml += value.ml;
      soldOut ||= value.soldOut;
    }
    raw.push({ edition, ml, soldOut, byVariety });
    rawWeights.push(weights[Math.min(index, weights.length - 1)]!);
  });
  if (raw.length === 0) return null;

  const sum = rawWeights.reduce((a, b) => a + b, 0);
  // All-zero weights cannot be renormalised; treat the editions as equally important.
  const normalised = sum > 0 ? rawWeights.map((w) => w / sum) : rawWeights.map(() => 1 / raw.length);
  const used: UsedEdition[] = raw.map((entry, i) => ({ ...entry, weight: normalised[i]! }));

  const weightedTotal = used.reduce((acc, u) => acc + u.weight * u.ml, 0);
  const shares = new Map<Id, number>();
  for (const u of used) {
    for (const varietyId of u.byVariety.keys()) if (!shares.has(varietyId)) shares.set(varietyId, 0);
  }
  for (const varietyId of shares.keys()) {
    const weighted = used.reduce((acc, u) => acc + u.weight * (u.byVariety.get(varietyId)?.ml ?? 0), 0);
    shares.set(varietyId, weightedTotal > 0 ? weighted / weightedTotal : 0);
  }
  return { used, shares };
}
