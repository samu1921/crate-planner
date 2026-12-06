import type { ArticleInfo, CategoryInfo, Locale, VarietyInfo } from '@crate-planner/domain';
import { packageLabel } from '@crate-planner/domain';
import { asc, eq } from 'drizzle-orm';
import type { Executor } from '../db/client.js';
import { articles, categories, clubs, suppliers, varieties } from '../db/schema.js';
import { notFound } from '../errors.js';

/**
 * The club's whole assortment in memory. Clubs have dozens of articles, and the forecast, history, invoice matching
 * and every view need most of it, so one load per call is simpler and faster than many small joins.
 */
export interface Catalog {
  suppliers: Map<string, typeof suppliers.$inferSelect>;
  categories: Map<string, typeof categories.$inferSelect>;
  varieties: Map<string, typeof varieties.$inferSelect>;
  articles: Map<string, typeof articles.$inferSelect>;
}

const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));

export async function loadCatalog(db: Executor, clubId: string): Promise<Catalog> {
  // Sequential on purpose: inside a transaction all statements share one connection
  const s = await db.select().from(suppliers).where(eq(suppliers.clubId, clubId));
  const c = await db.select().from(categories).where(eq(categories.clubId, clubId)).orderBy(asc(categories.sortOrder), asc(categories.name));
  const v = await db.select().from(varieties).where(eq(varieties.clubId, clubId)).orderBy(asc(varieties.sortOrder), asc(varieties.name));
  const a = await db.select().from(articles).where(eq(articles.clubId, clubId)).orderBy(asc(articles.name));
  return { suppliers: byId(s), categories: byId(c), varieties: byId(v), articles: byId(a) };
}

export const articleInfos = (catalog: Catalog): ArticleInfo[] => [...catalog.articles.values()];
export const varietyInfos = (catalog: Catalog): VarietyInfo[] => [...catalog.varieties.values()];
export const categoryInfos = (catalog: Catalog): CategoryInfo[] => [...catalog.categories.values()];

/** The article's own label, else "20 × 0,5 l" in the viewer's locale. */
export const labelOf = (article: ArticleInfo, locale: Locale): string => article.packageLabel ?? packageLabel(article, locale);

export async function loadClub(db: Executor, clubId: string) {
  const [club] = await db.select().from(clubs).where(eq(clubs.id, clubId)).limit(1);
  if (!club) throw notFound('club');
  return club;
}

/** Looks up an entity that must exist in the catalog (ids come from rows of the same club). */
export function need<T>(map: Map<string, T>, id: string, what: string): T {
  const found = map.get(id);
  if (!found) throw new Error(`${what} ${id} is missing from the catalog`);
  return found;
}
