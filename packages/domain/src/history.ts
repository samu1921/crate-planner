// Consumption history: order vs. consumption tables and the bridge from settled order lines to forecast input.
import type { DomainApi } from './api.js';
import { sortNewestFirst } from './forecast/stats.js';
import type { ArticleInfo, EventHistory, HistoryCell, HistoryEdition, Id, VarietyObservation } from './types.js';

function articleLookup(articles: readonly ArticleInfo[]): (id: Id) => ArticleInfo {
  const byId = new Map(articles.map((a) => [a.id, a]));
  return (id) => {
    const article = byId.get(id);
    if (!article) throw new Error(`unknown article ${id}`);
    return article;
  };
}

/** Automatic sold-out rule: something was ordered and everything of it was consumed. */
export function isSoldOut(orderedPackages: number, unitsPerPackage: number, consumedUnits: number | null): boolean {
  return consumedUnits !== null && orderedPackages > 0 && consumedUnits >= orderedPackages * unitsPerPackage;
}

export function toHistoryEdition(
  edition: { editionId: Id; eventId: Id; year: number; eventDate: string | null; headcount: number | null },
  lines: { articleId: Id; consumedUnits: number | null; soldOut: boolean }[],
  articles: ArticleInfo[],
): HistoryEdition {
  const article = articleLookup(articles);
  const byVariety = new Map<Id, VarietyObservation>();
  for (const line of lines) {
    const a = article(line.articleId);
    const existing = byVariety.get(a.varietyId);
    byVariety.set(a.varietyId, {
      varietyId: a.varietyId,
      consumedMl: (existing?.consumedMl ?? 0) + (line.consumedUnits ?? 0) * a.volumeMl,
      soldOut: (existing?.soldOut ?? false) || line.soldOut,
    });
  }
  return { ...edition, observations: [...byVariety.values()] };
}

type HistoryInput = Parameters<DomainApi['buildEventHistory']>[0];

/**
 * Only varieties that appear on an order line of some edition are listed (and categories with such varieties):
 * a table of never-ordered assortment would be noise. Inactive varieties with past orders stay.
 */
export function buildEventHistory(input: HistoryInput): EventHistory {
  const article = articleLookup(input.articles);
  const editions = sortNewestFirst(input.editions);

  const emptyCell = (settled: boolean): HistoryCell => ({
    orderedUnits: 0,
    orderedMl: 0,
    consumedUnits: settled ? 0 : null,
    consumedMl: settled ? 0 : null,
    soldOut: false,
  });
  const add = (cell: HistoryCell, other: HistoryCell) => {
    cell.orderedUnits += other.orderedUnits;
    cell.orderedMl += other.orderedMl;
    if (cell.consumedUnits !== null && other.consumedUnits !== null) cell.consumedUnits += other.consumedUnits;
    if (cell.consumedMl !== null && other.consumedMl !== null) cell.consumedMl += other.consumedMl;
    cell.soldOut ||= other.soldOut;
  };

  const orderedVarieties = new Set<Id>();
  const cellsByVariety = new Map<Id, HistoryCell[]>();
  const cellsFor = (varietyId: Id): HistoryCell[] => {
    let cells = cellsByVariety.get(varietyId);
    if (!cells) {
      cells = editions.map((e) => emptyCell(e.status === 'settled'));
      cellsByVariety.set(varietyId, cells);
    }
    return cells;
  };

  editions.forEach((edition, column) => {
    const settled = edition.status === 'settled';
    for (const line of edition.lines) {
      const a = article(line.articleId);
      orderedVarieties.add(a.varietyId);
      const orderedUnits = line.orderedPackages * a.unitsPerPackage;
      const consumedUnits = settled ? (line.consumedUnits ?? 0) : null;
      add(cellsFor(a.varietyId)[column]!, {
        orderedUnits,
        orderedMl: orderedUnits * a.volumeMl,
        consumedUnits,
        consumedMl: consumedUnits === null ? null : consumedUnits * a.volumeMl,
        soldOut: line.soldOut,
      });
    }
  });

  const categories: EventHistory['categories'] = [];
  for (const category of input.categories) {
    const varieties = input.varieties.filter((v) => v.categoryId === category.id && orderedVarieties.has(v.id));
    if (varieties.length === 0) continue;
    const totals = editions.map((e) => emptyCell(e.status === 'settled'));
    const rows = varieties.map((v) => {
      const cells = cellsFor(v.id);
      cells.forEach((cell, column) => add(totals[column]!, cell));
      return { varietyId: v.id, cells };
    });
    categories.push({ categoryId: category.id, totals, varieties: rows });
  }

  return {
    eventId: input.eventId,
    editions: editions.map((e) => ({ editionId: e.editionId, year: e.year, status: e.status, headcount: e.headcount, orderAssumed: e.orderAssumed })),
    categories,
  };
}
