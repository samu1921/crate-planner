import type { Locale } from '@crate-planner/domain';
import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { Actor } from '../auth/context.js';
import type { Executor, Tx } from '../db/client.js';
import { articles, categories, suppliers, varieties } from '../db/schema.js';
import { ApiError, conflict, notFound } from '../errors.js';
import type { TOOLS } from '../mcp/contract.js';
import { writeAudit } from './audit.js';
import { labelOf, loadCatalog, need } from './catalog.js';
import { findByName, resolveRef } from './refs.js';
import { assertRole, inTransaction, isForeignKeyViolation, isUniqueViolation, validationError } from './support.js';

type Input<T extends keyof typeof TOOLS> = z.output<(typeof TOOLS)[T]['inputSchema']>;
type Patch<T extends keyof typeof TOOLS> = Partial<Omit<Input<T>, 'id'>>;

/** The unique indexes are the authority for names (a pre-check would race); their violation is `nameTaken`. */
async function guardNames<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('nameTaken');
    throw error;
  }
}

/** Deletes are blocked while the row is referenced (`restrict` foreign keys). */
async function guardInUse<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isForeignKeyViolation(error)) throw conflict('inUse');
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Views (tool outputs plus the ids and sort keys the UI needs)
// ---------------------------------------------------------------------------------------------------------------

const supplierView = (s: typeof suppliers.$inferSelect) => ({
  id: s.id,
  name: s.name,
  contactPerson: s.contactPerson,
  phone: s.phone,
  email: s.email,
  address: s.address,
});
const categoryView = (c: typeof categories.$inferSelect) => ({ id: c.id, name: c.name, bufferPercent: c.bufferPercent, sortOrder: c.sortOrder });

async function varietyViewOf(db: Executor, clubId: string, row: typeof varieties.$inferSelect) {
  const catalog = await loadCatalog(db, clubId);
  const substitute = row.substituteVarietyId ? catalog.varieties.get(row.substituteVarietyId) : undefined;
  return {
    id: row.id,
    name: row.name,
    category: need(catalog.categories, row.categoryId, 'category').name,
    categoryId: row.categoryId,
    substitute: substitute?.name ?? null,
    substituteVarietyId: row.substituteVarietyId,
    substituteFactor: row.substituteFactor,
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

async function articleViewOf(db: Executor, actor: Actor, row: typeof articles.$inferSelect) {
  const catalog = await loadCatalog(db, actor.clubId);
  return {
    id: row.id,
    name: row.name,
    supplier: need(catalog.suppliers, row.supplierId, 'supplier').name,
    supplierId: row.supplierId,
    variety: need(catalog.varieties, row.varietyId, 'variety').name,
    varietyId: row.varietyId,
    supplierArticleNo: row.supplierArticleNo,
    volumeMl: row.volumeMl,
    unitsPerPackage: row.unitsPerPackage,
    packageLabel: labelOf(row, actor.locale),
    customPackageLabel: row.packageLabel,
    active: row.active,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// list_assortment
// ---------------------------------------------------------------------------------------------------------------

export async function listAssortment(db: Executor, actor: Actor, input: Input<'list_assortment'>) {
  const catalog = await loadCatalog(db, actor.clubId);
  const supplier = input.supplier ? await resolveRef(db, actor.clubId, 'supplier', input.supplier) : undefined;
  const locale: Locale = actor.locale;

  const categoryRows = [...catalog.categories.values()].map((category) => {
    const varietyRows = [...catalog.varieties.values()]
      .filter((v) => v.categoryId === category.id && (input.includeInactive || v.active))
      .map((variety) => {
        const substitute = variety.substituteVarietyId ? catalog.varieties.get(variety.substituteVarietyId) : undefined;
        const items = [...catalog.articles.values()]
          .filter((a) => a.varietyId === variety.id && (input.includeInactive || a.active) && (!supplier || a.supplierId === supplier.id))
          .map((a) => ({
            id: a.id,
            name: a.name,
            supplier: need(catalog.suppliers, a.supplierId, 'supplier').name,
            supplierId: a.supplierId,
            supplierArticleNo: a.supplierArticleNo,
            volumeMl: a.volumeMl,
            unitsPerPackage: a.unitsPerPackage,
            packageLabel: labelOf(a, locale),
            customPackageLabel: a.packageLabel,
            active: a.active,
          }));
        return {
          id: variety.id,
          name: variety.name,
          active: variety.active,
          sortOrder: variety.sortOrder,
          substitute: substitute ? { variety: substitute.name, factor: variety.substituteFactor } : null,
          articles: items,
        };
      })
      .filter((v) => !supplier || v.articles.length > 0);
    return { ...categoryView(category), varieties: varietyRows };
  });
  return { suppliers: [...catalog.suppliers.values()].sort((a, b) => a.name.localeCompare(b.name)).map(supplierView), categories: categoryRows };
}

// ---------------------------------------------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------------------------------------------

export async function listSuppliers(db: Executor, actor: Actor) {
  const catalog = await loadCatalog(db, actor.clubId);
  return { suppliers: [...catalog.suppliers.values()].sort((a, b) => a.name.localeCompare(b.name)).map(supplierView) };
}

export async function createSupplier(db: Executor, actor: Actor, input: Input<'upsert_supplier'>) {
  assertRole(actor, 'editor');
  const { id: _id, ...fields } = input;
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      const [created] = await tx.insert(suppliers).values({ clubId: actor.clubId, ...fields }).returning();
      await writeAudit(tx, actor, 'supplier.create', created!.id, { name: created!.name });
      return created!;
    }),
  );
  return supplierView(row);
}

export async function updateSupplier(db: Executor, actor: Actor, id: string, patch: Patch<'upsert_supplier'>) {
  assertRole(actor, 'editor');
  const current = await resolveRef(db, actor.clubId, 'supplier', id);
  return updateSupplierRow(db, actor, current.id, patch);
}

async function updateSupplierRow(db: Executor, actor: Actor, id: string, patch: Patch<'upsert_supplier'>) {
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      const changes = definedOnly(patch);
      const [updated] = Object.keys(changes).length > 0 ? await tx.update(suppliers).set(changes).where(eq(suppliers.id, id)).returning() : await tx.select().from(suppliers).where(eq(suppliers.id, id));
      await writeAudit(tx, actor, 'supplier.update', id, { fields: Object.keys(changes) });
      return updated!;
    }),
  );
  return supplierView(row);
}

export async function upsertSupplier(db: Executor, actor: Actor, input: Input<'upsert_supplier'>) {
  assertRole(actor, 'editor');
  const existing = input.id ? await resolveRef(db, actor.clubId, 'supplier', input.id) : await findByName(db, actor.clubId, 'supplier', input.name);
  if (!existing) return { created: true, entity: await createSupplier(db, actor, input) };
  const patch = patchOf(input);
  return { created: false, entity: await updateSupplierRow(db, actor, existing.id, patch) };
}

export async function deleteSupplier(db: Executor, actor: Actor, id: string): Promise<void> {
  await deleteRow(db, actor, 'supplier', suppliers, id);
}

// ---------------------------------------------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------------------------------------------

export async function listCategories(db: Executor, actor: Actor) {
  const catalog = await loadCatalog(db, actor.clubId);
  return { categories: [...catalog.categories.values()].map(categoryView) };
}

export async function createCategory(db: Executor, actor: Actor, input: Input<'upsert_category'>) {
  assertRole(actor, 'editor');
  const { id: _id, ...fields } = input;
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      const [created] = await tx.insert(categories).values({ clubId: actor.clubId, ...fields }).returning();
      await writeAudit(tx, actor, 'category.create', created!.id, { name: created!.name });
      return created!;
    }),
  );
  return categoryView(row);
}

export async function updateCategory(db: Executor, actor: Actor, id: string, patch: Patch<'upsert_category'>) {
  assertRole(actor, 'editor');
  const current = await resolveRef(db, actor.clubId, 'category', id);
  return updateCategoryRow(db, actor, current.id, patch);
}

async function updateCategoryRow(db: Executor, actor: Actor, id: string, patch: Patch<'upsert_category'>) {
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      const changes = definedOnly(patch);
      const [updated] = Object.keys(changes).length > 0 ? await tx.update(categories).set(changes).where(eq(categories.id, id)).returning() : await tx.select().from(categories).where(eq(categories.id, id));
      await writeAudit(tx, actor, 'category.update', id, { fields: Object.keys(changes) });
      return updated!;
    }),
  );
  return categoryView(row);
}

export async function upsertCategory(db: Executor, actor: Actor, input: Input<'upsert_category'>) {
  assertRole(actor, 'editor');
  const existing = input.id ? await resolveRef(db, actor.clubId, 'category', input.id) : await findByName(db, actor.clubId, 'category', input.name);
  if (!existing) return { created: true, entity: await createCategory(db, actor, input) };
  const patch = patchOf(input);
  return { created: false, entity: await updateCategoryRow(db, actor, existing.id, patch) };
}

export async function deleteCategory(db: Executor, actor: Actor, id: string): Promise<void> {
  await deleteRow(db, actor, 'category', categories, id);
}

// ---------------------------------------------------------------------------------------------------------------
// Varieties
// ---------------------------------------------------------------------------------------------------------------

export async function listVarieties(db: Executor, actor: Actor) {
  const catalog = await loadCatalog(db, actor.clubId);
  const views = [];
  for (const row of catalog.varieties.values()) views.push(await varietyViewOf(db, actor.clubId, row));
  return { varieties: views };
}

/** A→B→A (or A→A) would make "who takes over this demand" endless. */
async function assertNoSubstituteCycle(db: Executor, clubId: string, varietyId: string | null, substituteId: string) {
  const catalog = await loadCatalog(db, clubId);
  const seen = new Set<string>();
  for (let next: string | null | undefined = substituteId; next; next = catalog.varieties.get(next)?.substituteVarietyId) {
    if (next === varietyId || seen.has(next)) throw new ApiError(400, 'substituteCycle');
    seen.add(next);
  }
}

async function varietyFields(db: Executor, actor: Actor, varietyId: string | null, input: Patch<'upsert_variety'>) {
  const fields: Partial<typeof varieties.$inferInsert> = {};
  if (input.name !== undefined) fields.name = input.name;
  if (input.category !== undefined) fields.categoryId = (await resolveRef(db, actor.clubId, 'category', input.category)).id;
  if (input.substitute !== undefined) {
    if (input.substitute === null) fields.substituteVarietyId = null;
    else {
      const substitute = await resolveRef(db, actor.clubId, 'variety', input.substitute);
      await assertNoSubstituteCycle(db, actor.clubId, varietyId, substitute.id);
      fields.substituteVarietyId = substitute.id;
    }
  }
  if (input.substituteFactor !== undefined) fields.substituteFactor = input.substituteFactor;
  if (input.active !== undefined) fields.active = input.active;
  if (input.sortOrder !== undefined) fields.sortOrder = input.sortOrder;
  return fields;
}

export async function createVariety(db: Executor, actor: Actor, input: Input<'upsert_variety'>) {
  assertRole(actor, 'editor');
  if (input.category === undefined) throw validationError('category', 'category is required when creating a variety', 'invalid_type');
  const fields = await varietyFields(db, actor, null, input);
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      const [created] = await tx
        .insert(varieties)
        .values({ clubId: actor.clubId, name: input.name, categoryId: fields.categoryId!, ...fields })
        .returning();
      await writeAudit(tx, actor, 'variety.create', created!.id, { name: created!.name });
      return created!;
    }),
  );
  return varietyViewOf(db, actor.clubId, row);
}

export async function updateVariety(db: Executor, actor: Actor, id: string, patch: Patch<'upsert_variety'>) {
  assertRole(actor, 'editor');
  const current = await resolveRef(db, actor.clubId, 'variety', id);
  return updateVarietyRow(db, actor, current.id, patch);
}

async function updateVarietyRow(db: Executor, actor: Actor, id: string, patch: Patch<'upsert_variety'>) {
  const fields = await varietyFields(db, actor, id, patch);
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      const [updated] = Object.keys(fields).length > 0 ? await tx.update(varieties).set(fields).where(eq(varieties.id, id)).returning() : await tx.select().from(varieties).where(eq(varieties.id, id));
      await writeAudit(tx, actor, 'variety.update', id, { fields: Object.keys(fields) });
      return updated!;
    }),
  );
  return varietyViewOf(db, actor.clubId, row);
}

export async function upsertVariety(db: Executor, actor: Actor, input: Input<'upsert_variety'>) {
  assertRole(actor, 'editor');
  const existing = input.id ? await resolveRef(db, actor.clubId, 'variety', input.id) : await findByName(db, actor.clubId, 'variety', input.name);
  if (!existing) return { created: true, entity: await createVariety(db, actor, input) };
  const patch = patchOf(input);
  return { created: false, entity: await updateVarietyRow(db, actor, existing.id, patch) };
}

export async function deleteVariety(db: Executor, actor: Actor, id: string): Promise<void> {
  await deleteRow(db, actor, 'variety', varieties, id);
}

// ---------------------------------------------------------------------------------------------------------------
// Articles
// ---------------------------------------------------------------------------------------------------------------

export async function listArticles(db: Executor, actor: Actor, filter: { supplierId?: string | undefined; varietyId?: string | undefined; includeInactive?: boolean | undefined }) {
  const catalog = await loadCatalog(db, actor.clubId);
  const rows = [...catalog.articles.values()].filter(
    (a) => (!filter.supplierId || a.supplierId === filter.supplierId) && (!filter.varietyId || a.varietyId === filter.varietyId) && (filter.includeInactive || a.active),
  );
  const views = [];
  for (const row of rows) views.push(await articleViewOf(db, actor, row));
  return { articles: views };
}

/** Insert values of a new article; shared with the invoice mapping that creates articles. */
export async function insertArticle(
  tx: Tx,
  actor: Actor,
  values: { supplierId: string; varietyId: string; name: string; supplierArticleNo?: string | null | undefined; volumeMl: number; unitsPerPackage: number; packageLabel?: string | null | undefined; active?: boolean | undefined },
) {
  const [created] = await tx.insert(articles).values({ clubId: actor.clubId, ...values }).returning();
  await writeAudit(tx, actor, 'article.create', created!.id, { name: created!.name });
  return created!;
}

export async function createArticle(db: Executor, actor: Actor, input: Input<'upsert_article'>) {
  assertRole(actor, 'editor');
  if (input.supplier === undefined) throw validationError('supplier', 'supplier is required when creating an article', 'invalid_type');
  if (input.variety === undefined) throw validationError('variety', 'variety is required when creating an article', 'invalid_type');
  if (input.volumeMl === undefined) throw validationError('volumeMl', 'volumeMl is required when creating an article', 'invalid_type');
  if (input.unitsPerPackage === undefined) throw validationError('unitsPerPackage', 'unitsPerPackage is required when creating an article', 'invalid_type');
  const supplier = await resolveRef(db, actor.clubId, 'supplier', input.supplier);
  const variety = await resolveRef(db, actor.clubId, 'variety', input.variety);
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      return insertArticle(tx, actor, {
        supplierId: supplier.id,
        varietyId: variety.id,
        name: input.name,
        supplierArticleNo: input.supplierArticleNo,
        volumeMl: input.volumeMl!,
        unitsPerPackage: input.unitsPerPackage!,
        packageLabel: input.packageLabel,
        active: input.active,
      });
    }),
  );
  return articleViewOf(db, actor, row);
}

export async function updateArticle(db: Executor, actor: Actor, id: string, patch: Patch<'upsert_article'>) {
  assertRole(actor, 'editor');
  const current = await resolveRef(db, actor.clubId, 'article', id);
  return updateArticleRow(db, actor, current, patch);
}

async function updateArticleRow(db: Executor, actor: Actor, current: typeof articles.$inferSelect, patch: Patch<'upsert_article'>) {
  const fields: Partial<typeof articles.$inferInsert> = {};
  if (patch.supplier !== undefined) {
    const supplier = await resolveRef(db, actor.clubId, 'supplier', patch.supplier);
    if (supplier.id !== current.supplierId) throw validationError('supplier', 'the supplier of an article cannot be changed');
  }
  if (patch.variety !== undefined) fields.varietyId = (await resolveRef(db, actor.clubId, 'variety', patch.variety)).id;
  if (patch.name !== undefined) fields.name = patch.name;
  if (patch.supplierArticleNo !== undefined) fields.supplierArticleNo = patch.supplierArticleNo;
  if (patch.volumeMl !== undefined) fields.volumeMl = patch.volumeMl;
  if (patch.unitsPerPackage !== undefined) fields.unitsPerPackage = patch.unitsPerPackage;
  if (patch.packageLabel !== undefined) fields.packageLabel = patch.packageLabel;
  if (patch.active !== undefined) fields.active = patch.active;
  const row = await guardNames(() =>
    inTransaction(db, async (tx) => {
      const [updated] = Object.keys(fields).length > 0 ? await tx.update(articles).set(fields).where(eq(articles.id, current.id)).returning() : [current];
      await writeAudit(tx, actor, 'article.update', current.id, { fields: Object.keys(fields) });
      return updated!;
    }),
  );
  return articleViewOf(db, actor, row);
}

export async function upsertArticle(db: Executor, actor: Actor, input: Input<'upsert_article'>) {
  assertRole(actor, 'editor');
  let existing: typeof articles.$inferSelect | undefined;
  let matchedByName = false;
  if (input.id) existing = await resolveRef(db, actor.clubId, 'article', input.id);
  else {
    if (input.supplier === undefined) throw validationError('supplier', 'supplier is required to find an article without id', 'invalid_type');
    const supplier = await resolveRef(db, actor.clubId, 'supplier', input.supplier);
    if (input.supplierArticleNo) {
      [existing] = await db
        .select()
        .from(articles)
        .where(and(eq(articles.supplierId, supplier.id), eq(articles.supplierArticleNo, input.supplierArticleNo)))
        .limit(1);
    }
    if (!existing) {
      existing = await findByName(db, actor.clubId, 'article', input.name, eq(articles.supplierId, supplier.id));
      matchedByName = true;
    }
  }
  if (!existing) return { created: true, entity: await createArticle(db, actor, input) };
  // Found by article number, the name is part of what may change; found by name it is only the key
  const patch = patchOf(input, !matchedByName);
  return { created: false, entity: await updateArticleRow(db, actor, existing, patch) };
}

export async function deleteArticle(db: Executor, actor: Actor, id: string): Promise<void> {
  await deleteRow(db, actor, 'article', articles, id);
}

// ---------------------------------------------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------------------------------------------

/** What an upsert changes: everything but the id; a row matched by name keeps its spelling of the name. */
export function patchOf<T extends { id?: string | undefined; name: string }>(input: T, keepName = Boolean(input.id)): Partial<Omit<T, 'id'>> {
  const { id: _id, ...rest } = input;
  if (keepName) return rest;
  const { name: _name, ...withoutName } = rest;
  return withoutName as unknown as Partial<Omit<T, 'id'>>;
}

function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

async function deleteRow(
  db: Executor,
  actor: Actor,
  entity: 'supplier' | 'category' | 'variety' | 'article',
  table: typeof suppliers | typeof categories | typeof varieties | typeof articles,
  id: string,
): Promise<void> {
  assertRole(actor, 'admin');
  const row = await resolveRef(db, actor.clubId, entity, id);
  await guardInUse(() =>
    inTransaction(db, async (tx) => {
      const deleted = await tx.delete(table).where(and(eq(table.id, row.id), eq(table.clubId, actor.clubId))).returning({ id: table.id });
      if (deleted.length === 0) throw notFound(entity);
      await writeAudit(tx, actor, `${entity}.delete`, row.id, { name: row.name });
    }),
  );
}
