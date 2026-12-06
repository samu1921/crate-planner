import type { AliasInfo, InvoiceDiscrepancy, InvoiceInput, LineMatch, Locale } from '@crate-planner/domain';
import { aggregateConsumption, isSoldOut, matchInvoiceLines, normalizeArticleName, toCents, validateInvoice } from '@crate-planner/domain';
import { and, eq, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import type { Actor } from '../auth/context.js';
import type { Executor, Tx } from '../db/client.js';
import { articleAliases, editions, events, invoices, orderLines } from '../db/schema.js';
import { conflict, notFound } from '../errors.js';
import { translator } from '../i18n.js';
import type { TOOLS } from '../mcp/contract.js';
import { writeAudit } from './audit.js';
import { insertArticle } from './assortment.js';
import { articleInfos, labelOf, loadCatalog, need, type Catalog } from './catalog.js';
import { bumpVersion, lockEdition } from './editions.js';
import { resolveEdition, resolveRef } from './refs.js';
import { actorUserId, assertRole, inTransaction, isUniqueViolation, validationError } from './support.js';
import { editionSummaryOf, invoiceCanApply, loadEditionView } from './views.js';

type Input<T extends keyof typeof TOOLS> = z.output<(typeof TOOLS)[T]['inputSchema']>;
type InvoiceRow = typeof invoices.$inferSelect;

/** A mapping confirmed by a person. */
const confirmed = (lineIndex: number, articleId: string): LineMatch => ({ lineIndex, status: 'matched', articleId, via: 'confirmed', score: 1 });

const toInvoiceInput = (row: InvoiceRow): InvoiceInput => ({
  supplierId: row.supplierId,
  invoiceNo: row.invoiceNo,
  invoiceDate: row.invoiceDate,
  lines: row.lines,
  total: row.totalCents / 100,
});

async function loadAliases(db: Executor, clubId: string, supplierId: string): Promise<AliasInfo[]> {
  const rows = await db.select().from(articleAliases).where(and(eq(articleAliases.clubId, clubId), eq(articleAliases.supplierId, supplierId)));
  return rows.map((r) => ({ supplierId: r.supplierId, supplierArticleNo: r.supplierArticleNo, normalizedName: r.normalizedName, articleId: r.articleId }));
}

/** A match to an article that no longer exists counts as unmatched (the article was deleted after matching). */
function usableMatches(matches: LineMatch[], catalog: Catalog): LineMatch[] {
  return matches.map((m) => (m.status === 'matched' && !catalog.articles.has(m.articleId) ? { lineIndex: m.lineIndex, status: 'unmatched', candidates: [], candidateVarietyIds: [] } : m));
}

// ---------------------------------------------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------------------------------------------

function discrepancyMessage(d: InvoiceDiscrepancy, locale: Locale, catalog: Catalog): string {
  const t = translator(locale);
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const euro = (cents: number) => money.format(cents / 100);
  const litres = (ml: number) => t('units.litres', { value: new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 3 }).format(ml / 1000) });
  const key = `invoice.discrepancy.${d.kind}`;
  switch (d.kind) {
    case 'lineTotal':
      return t(key, { line: d.lineIndex + 1, expected: euro(d.expectedCents), actual: euro(d.actualCents) });
    case 'invoiceTotal':
      return t(key, { expected: euro(d.expectedCents), actual: euro(d.actualCents) });
    case 'nonPositiveQuantity':
    case 'fractionalQuantity':
      return t(key, { line: d.lineIndex + 1 });
    case 'packageMismatch':
      return t(key, { line: d.lineIndex + 1, article: need(catalog.articles, d.articleId, 'article').name, hint: d.hintUnits, units: d.articleUnits });
    case 'volumeMismatch':
      return t(key, { line: d.lineIndex + 1, article: need(catalog.articles, d.articleId, 'article').name, hint: litres(d.hintMl), volume: litres(d.articleMl) });
  }
}

/** Units of one line, or null when the line cannot be aggregated (unmatched, deposit, odd quantity). */
function lineUnits(input: InvoiceInput, match: LineMatch, catalog: Catalog): number | null {
  if (match.status !== 'matched') return null;
  try {
    const line = input.lines[match.lineIndex]!;
    return aggregateConsumption({ ...input, lines: [line] }, [{ ...match, lineIndex: 0 }], articleInfos(catalog))[0]?.units ?? null;
  } catch {
    return null;
  }
}

/** `invoiceOut` of the contract. */
export async function invoiceViewOf(db: Executor, actor: Actor, row: InvoiceRow, catalogIn?: Catalog) {
  const catalog = catalogIn ?? (await loadCatalog(db, actor.clubId));
  const input = toInvoiceInput(row);
  const matches = usableMatches(row.matches, catalog);
  const [editionRow] = await db
    .select({ edition: editions, eventName: events.name })
    .from(editions)
    .innerJoin(events, eq(events.id, editions.eventId))
    .where(eq(editions.id, row.editionId))
    .limit(1);
  if (!editionRow) throw notFound('edition');

  const lines = matches.map((m) => {
    const line = row.lines[m.lineIndex]!;
    const article = m.status === 'matched' ? need(catalog.articles, m.articleId, 'article') : null;
    const candidates = m.status === 'unmatched' ? m.candidates : [];
    return {
      lineIndex: m.lineIndex,
      description: line.description,
      status: m.status,
      via: m.status === 'matched' ? m.via : null,
      article: article ? { id: article.id, name: article.name } : null,
      units: lineUnits(input, m, catalog),
      candidates: candidates.map((c) => {
        const a = need(catalog.articles, c.articleId, 'article');
        return { articleId: a.id, name: a.name, packageLabel: labelOf(a, actor.locale), score: c.score };
      }),
      candidateVarieties: (m.status === 'unmatched' ? m.candidateVarietyIds : []).map((id) => ({ id, name: need(catalog.varieties, id, 'variety').name })),
    };
  });
  const unmatchedCount = matches.filter((m) => m.status === 'unmatched').length;

  let consumptionPreview: { article: string; units: number; orderedUnits: number; soldOut: boolean }[] = [];
  if (unmatchedCount === 0) {
    try {
      const consumed = new Map(aggregateConsumption(input, matches, articleInfos(catalog)).map((c) => [c.articleId, c.units]));
      const ordered = new Map((await db.select().from(orderLines).where(eq(orderLines.editionId, row.editionId))).map((l) => [l.articleId, l]));
      consumptionPreview = [...new Set([...consumed.keys(), ...ordered.keys()])].map((articleId) => {
        const article = need(catalog.articles, articleId, 'article');
        const line = ordered.get(articleId);
        const units = consumed.get(articleId) ?? 0;
        const orderedPackages = line?.orderedPackages ?? 0;
        return {
          article: article.name,
          units,
          orderedUnits: orderedPackages * article.unitsPerPackage,
          soldOut: line?.soldOutManual ? line.soldOut : isSoldOut(orderedPackages, article.unitsPerPackage, units),
        };
      });
    } catch {
      // Quantities that cannot be aggregated are already reported as discrepancies
    }
  }

  return {
    invoiceId: row.id,
    edition: editionSummaryOf(editionRow.edition, editionRow.eventName),
    status: row.status,
    invoiceNo: row.invoiceNo,
    invoiceDate: row.invoiceDate,
    forced: row.forced,
    appliedAt: row.appliedAt,
    validation: {
      ok: row.validation.ok,
      discrepancies: row.validation.discrepancies.map((d) => ({
        kind: d.kind,
        lineIndex: 'lineIndex' in d ? d.lineIndex : null,
        message: discrepancyMessage(d, actor.locale, catalog),
      })),
      linesTotal: row.validation.linesTotalCents / 100,
      invoiceTotal: row.validation.invoiceTotalCents / 100,
    },
    lines,
    unmatchedCount,
    canApply: unmatchedCount === 0 && invoiceCanApply(row),
    consumptionPreview,
  };
}

async function loadInvoice(db: Executor, clubId: string, invoiceId: string): Promise<InvoiceRow> {
  const [row] = await db.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.clubId, clubId))).limit(1);
  if (!row) throw notFound('invoice');
  return row;
}

/** REST `GET /api/editions/:id/invoice`. */
export async function getInvoice(db: Executor, actor: Actor, input: Input<'get_edition'>) {
  const edition = await resolveEdition(db, actor.clubId, input.edition);
  const [row] = await db.select().from(invoices).where(eq(invoices.editionId, edition.id)).limit(1);
  if (!row) throw notFound('invoice');
  return invoiceViewOf(db, actor, row);
}

// ---------------------------------------------------------------------------------------------------------------
// record_invoice
// ---------------------------------------------------------------------------------------------------------------

export async function recordInvoice(db: Executor, actor: Actor, input: Input<'record_invoice'>) {
  assertRole(actor, 'editor');
  const edition = await resolveEdition(db, actor.clubId, input.edition);
  const supplierId = input.supplier ? (await resolveRef(db, actor.clubId, 'supplier', input.supplier)).id : edition.supplierId;
  const catalog = await loadCatalog(db, actor.clubId);

  const invoiceInput: InvoiceInput = {
    supplierId,
    invoiceNo: input.invoiceNo ?? null,
    invoiceDate: input.invoiceDate ?? null,
    lines: input.lines.map((l) => ({
      supplierArticleNo: l.supplierArticleNo ?? null,
      description: l.description,
      quantity: l.quantity,
      packageHint: l.packageHint ?? null,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
    })),
    total: input.total,
  };
  const matches = matchInvoiceLines(invoiceInput, { articles: articleInfos(catalog), aliases: await loadAliases(db, actor.clubId, supplierId) });
  const validation = validateInvoice(invoiceInput, matches, articleInfos(catalog));
  const values = {
    supplierId,
    invoiceNo: invoiceInput.invoiceNo ?? null,
    invoiceDate: invoiceInput.invoiceDate ?? null,
    lines: invoiceInput.lines,
    totalCents: toCents(input.total),
    validation,
    matches,
    status: 'pending_review' as const,
    forced: false,
    appliedAt: null,
    appliedBy: null,
  };

  const invoiceId = await inTransaction(db, async (tx) => {
    // The edition row serialises concurrent recordings; the unique index on edition_id backs it up.
    await lockEdition(tx, actor.clubId, edition.id);
    const [existing] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.editionId, edition.id));
    const [row] = existing
      ? await tx.update(invoices).set(values).where(eq(invoices.id, existing.id)).returning()
      : await tx.insert(invoices).values({ ...values, clubId: actor.clubId, editionId: edition.id, createdBy: actorUserId(actor) }).returning();
    await writeAudit(tx, actor, 'invoice.record', row!.id, { editionId: edition.id, replaced: Boolean(existing), lines: invoiceInput.lines.length });
    if (input.apply && invoiceCanApply(row!) && matches.every((m) => m.status !== 'unmatched')) await applyInTransaction(tx, actor, row!.id, false);
    return row!.id;
  });
  return invoiceViewOf(db, actor, await loadInvoice(db, actor.clubId, invoiceId));
}

// ---------------------------------------------------------------------------------------------------------------
// confirm_invoice_mapping
// ---------------------------------------------------------------------------------------------------------------

async function rememberAlias(tx: Tx, actor: Actor, supplierId: string, line: InvoiceRow['lines'][number], articleId: string) {
  const articleNo = line.supplierArticleNo?.trim() || null;
  const normalizedName = articleNo ? null : normalizeArticleName(line.description) || null;
  if (!articleNo && !normalizedName) return;
  const where = articleNo
    ? and(eq(articleAliases.supplierId, supplierId), eq(articleAliases.supplierArticleNo, articleNo))
    : and(eq(articleAliases.supplierId, supplierId), isNull(articleAliases.supplierArticleNo), eq(articleAliases.normalizedName, normalizedName!));
  const [existing] = await tx.select({ id: articleAliases.id }).from(articleAliases).where(where).limit(1);
  if (existing) await tx.update(articleAliases).set({ articleId }).where(eq(articleAliases.id, existing.id));
  else await tx.insert(articleAliases).values({ clubId: actor.clubId, supplierId, supplierArticleNo: articleNo, normalizedName, articleId, createdBy: actorUserId(actor) });
}

export async function confirmInvoiceMapping(db: Executor, actor: Actor, input: Input<'confirm_invoice_mapping'>) {
  assertRole(actor, 'editor');
  const invoice = await loadInvoice(db, actor.clubId, input.invoiceId);

  const seen = new Set<number>();
  const resolved: { lineIndex: number; articleId?: string; newArticle?: NonNullable<(typeof input.mappings)[number]['newArticle']> & { varietyId: string } }[] = [];
  for (const [index, mapping] of input.mappings.entries()) {
    const path = `mappings.${index}`;
    const line = invoice.lines[mapping.lineIndex];
    if (!line) throw validationError(`${path}.lineIndex`, 'the invoice has no such line');
    if (seen.has(mapping.lineIndex)) throw validationError(`${path}.lineIndex`, 'the line is mapped twice');
    seen.add(mapping.lineIndex);
    if (invoice.matches[mapping.lineIndex]?.status === 'deposit') throw validationError(`${path}.lineIndex`, 'deposit lines are not mapped to articles');
    if (mapping.article !== undefined) {
      const article = await resolveRef(db, actor.clubId, 'article', mapping.article);
      if (article.supplierId !== invoice.supplierId) throw validationError(`${path}.article`, 'the article belongs to a different supplier than the invoice');
      resolved.push({ lineIndex: mapping.lineIndex, articleId: article.id });
    } else {
      const variety = await resolveRef(db, actor.clubId, 'variety', mapping.newArticle!.variety);
      resolved.push({ lineIndex: mapping.lineIndex, newArticle: { ...mapping.newArticle!, varietyId: variety.id } });
    }
  }

  try {
    await inTransaction(db, async (tx) => {
      const edition = await lockEdition(tx, actor.clubId, invoice.editionId);
      const [current] = await tx.select().from(invoices).where(eq(invoices.id, invoice.id)).for('update');
      const matches = [...current!.matches];
      for (const mapping of resolved) {
        const line = current!.lines[mapping.lineIndex]!;
        let articleId = mapping.articleId;
        if (!articleId) {
          const spec = mapping.newArticle!;
          const created = await insertArticle(tx, actor, {
            supplierId: invoice.supplierId,
            varietyId: spec.varietyId,
            name: spec.name,
            // The store's own number for the substitute, unless the caller says otherwise
            supplierArticleNo: spec.supplierArticleNo !== undefined ? spec.supplierArticleNo : line.supplierArticleNo,
            volumeMl: spec.volumeMl,
            unitsPerPackage: spec.unitsPerPackage,
            packageLabel: spec.packageLabel,
          });
          articleId = created.id;
        }
        matches[mapping.lineIndex] = confirmed(mapping.lineIndex, articleId);
        if (input.rememberAlias) await rememberAlias(tx, actor, invoice.supplierId, line, articleId);
      }

      // Aliases and new articles may resolve other still-unmatched lines of this invoice as well.
      const catalog = await loadCatalog(tx, actor.clubId);
      const invoiceInput = toInvoiceInput(current!);
      const fresh = matchInvoiceLines(invoiceInput, { articles: articleInfos(catalog), aliases: await loadAliases(tx, actor.clubId, invoice.supplierId) });
      const merged = matches.map((m, i) => (m.status === 'unmatched' ? fresh[i]! : m));
      const validation = validateInvoice(invoiceInput, merged, articleInfos(catalog));

      // Changed mappings make an applied invoice's consumption outdated: it has to be applied again.
      await tx
        .update(invoices)
        .set({ matches: merged, validation, status: 'pending_review', forced: false, appliedAt: null, appliedBy: null })
        .where(eq(invoices.id, invoice.id));
      await writeAudit(tx, actor, 'invoice.mapping', invoice.id, { editionId: edition.id, lines: resolved.map((r) => r.lineIndex), rememberAlias: input.rememberAlias });
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('nameTaken', { field: 'supplierArticleNo' });
    throw error;
  }
  return invoiceViewOf(db, actor, await loadInvoice(db, actor.clubId, invoice.id));
}

// ---------------------------------------------------------------------------------------------------------------
// apply_invoice
// ---------------------------------------------------------------------------------------------------------------

/** Writes the invoice's consumption into the edition, all or nothing (the caller provides the transaction). */
async function applyInTransaction(tx: Tx, actor: Actor, invoiceId: string, force: boolean): Promise<void> {
  const [invoice] = await tx.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.clubId, actor.clubId))).for('update');
  if (!invoice) throw notFound('invoice');
  const edition = await lockEdition(tx, actor.clubId, invoice.editionId);
  const catalog = await loadCatalog(tx, actor.clubId);
  const input = toInvoiceInput(invoice);
  const matches = usableMatches(invoice.matches, catalog);

  const unmatched = matches.filter((m) => m.status === 'unmatched').map((m) => m.lineIndex);
  if (unmatched.length > 0) throw conflict('invoiceUnmatched', { lineIndexes: unmatched });

  // Articles may have changed since the invoice was recorded, so the plausibility checks run again.
  const validation = validateInvoice(input, matches, articleInfos(catalog));
  // Quantities that are not whole bottles cannot be summed, force or not.
  const unusable = validation.discrepancies.some((d) => d.kind === 'nonPositiveQuantity' || d.kind === 'fractionalQuantity');
  if (unusable || (!validation.ok && !force)) throw conflict('invoiceDiscrepancies', { discrepancies: validation.discrepancies });

  const units = new Map(aggregateConsumption(input, matches, articleInfos(catalog)).map((c) => [c.articleId, c.units]));
  const lines = await tx.select().from(orderLines).where(eq(orderLines.editionId, edition.id));
  for (const line of lines) {
    const consumed = units.get(line.articleId) ?? 0;
    // A line the invoice created earlier, and the invoice no longer lists: it has no reason to exist
    if (line.origin === 'invoice' && line.orderedPackages === 0 && consumed === 0) {
      await tx.delete(orderLines).where(eq(orderLines.id, line.id));
      continue;
    }
    const soldOut = line.soldOutManual ? line.soldOut : isSoldOut(line.orderedPackages, need(catalog.articles, line.articleId, 'article').unitsPerPackage, consumed);
    await tx.update(orderLines).set({ consumedUnits: consumed, soldOut }).where(eq(orderLines.id, line.id));
  }
  const ordered = new Set(lines.map((l) => l.articleId));
  for (const [articleId, consumed] of units) {
    if (!ordered.has(articleId)) await tx.insert(orderLines).values({ editionId: edition.id, articleId, orderedPackages: 0, consumedUnits: consumed, origin: 'invoice' });
  }

  await bumpVersion(tx, edition, { status: 'settled' });
  const forced = !validation.ok;
  await tx
    .update(invoices)
    .set({ validation, matches, status: 'applied', forced, appliedAt: new Date(), appliedBy: actorUserId(actor) })
    .where(eq(invoices.id, invoice.id));
  await writeAudit(tx, actor, 'invoice.apply', invoice.id, { editionId: edition.id, forced, articles: units.size });
}

export async function applyInvoice(db: Executor, actor: Actor, input: Input<'apply_invoice'>) {
  assertRole(actor, 'editor');
  const invoice = await loadInvoice(db, actor.clubId, input.invoiceId);
  await inTransaction(db, (tx) => applyInTransaction(tx, actor, invoice.id, input.force));
  const view = await invoiceViewOf(db, actor, await loadInvoice(db, actor.clubId, invoice.id));
  return { ...view, edition: await loadEditionView(db, actor, invoice.editionId) };
}

