/**
 * Human-readable summaries for the `content` text of tool results, in the user's locale. They help the model talk to
 * the user and name the next call; the full detail is in `structuredContent`. Numbers and dates go through Intl,
 * wording comes from the `mcp` catalog.
 */
import type { Locale, Translate } from '@crate-planner/domain';
import type { z } from 'zod';
import type { TOOLS, ToolName } from './contract.js';

export type Out<K extends ToolName> = z.output<(typeof TOOLS)[K]['outputSchema']>;

export interface SummaryContext {
  t: Translate;
  locale: Locale;
}

type EditionView = Out<'get_edition'>;
type InvoiceView = Out<'record_invoice'>;

const join = (lines: (string | null | false | undefined)[]) => lines.filter((l): l is string => typeof l === 'string' && l !== '').join('\n');

function formatters({ t, locale }: SummaryContext) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' });
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' });
  return {
    litres: (liters: number) => t('units.litres', { value: new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(liters) }),
    number: (value: number) => number.format(value),
    money: (value: number) => money.format(value),
    /** "2026-12-12" → "12. Dezember 2026" */
    date: (iso: string) => date.format(new Date(`${iso}T00:00:00Z`)),
    /** Club-local wall-clock time ("2026-12-11T16:00"): formatted as written, without any zone conversion. */
    localDateTime: (value: string) => dateTime.format(new Date(/(Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`)),
    /** Bottles when a package holds a single bottle (wine), otherwise crates/packages. */
    quantity: (count: number, unitsPerPackage: number) => t(unitsPerPackage === 1 ? 'units.bottles' : 'units.packages', { count }),
    bottles: (count: number) => t('units.bottles', { count }),
  };
}

function editionBody(view: EditionView, ctx: SummaryContext): string {
  const { t } = ctx;
  const f = formatters(ctx);
  const facts = [
    t('mcp.edition.header', { event: view.event, year: view.year, status: t(`enums.editionStatus.${view.status}`), version: view.version }),
    view.orderNumber && t('mcp.edition.orderNumber', { value: view.orderNumber }),
    view.eventDate && t('mcp.edition.eventDate', { value: f.date(view.eventDate) }),
    view.handoverAt && t('mcp.edition.handover', { kind: t(`enums.handover.${view.handover}`), value: f.localDateTime(view.handoverAt) }),
    view.returnAt && t('mcp.edition.returnAt', { value: f.localDateTime(view.returnAt) }),
    view.location && t('mcp.edition.location', { value: view.location.replace(/\s*\n\s*/g, ', ') }),
    view.headcount && t('mcp.edition.headcount', { count: view.headcount }),
    t('mcp.edition.supplier', { value: view.supplier.name }),
  ].filter((part): part is string => typeof part === 'string' && part !== '');
  // The header is a sentence of its own; the facts that follow are short phrases on one line.
  const [header, ...rest] = facts;

  const lines = view.lines.length
    ? [
        t('mcp.edition.linesHeader'),
        ...view.lines.map((line) => {
          const base = t('mcp.edition.line', {
            article: line.article.name,
            quantity: f.quantity(line.orderedPackages, line.unitsPerPackage),
            packageLabel: line.packageLabel,
          });
          const extras = [
            line.suggestedPackages !== null && line.suggestedPackages !== line.orderedPackages && t('mcp.edition.lineSuggested', { quantity: f.quantity(line.suggestedPackages, line.unitsPerPackage) }),
            line.manualOverride && t('mcp.edition.lineManual'),
            line.consumedUnits !== null && t('mcp.edition.lineConsumed', { quantity: f.bottles(line.consumedUnits) }),
            line.soldOut && t('mcp.edition.lineSoldOut'),
          ].filter((x): x is string => typeof x === 'string');
          return extras.length ? `${base}; ${extras.join('; ')}` : base;
        }),
      ]
    : [t('mcp.edition.noLines')];

  const invoice = view.invoice && t(view.invoice.canApply && view.invoice.status === 'pending_review' ? 'mcp.edition.invoiceReady' : 'mcp.edition.invoice', { status: t(`enums.invoiceStatus.${view.invoice.status}`) });
  return join([header, rest.join('; ') + (rest.length ? '.' : ''), ...lines, invoice]);
}

/** Lead sentence + the edition as it is now (create/update/apply/set lines). */
export const editionSummary = (view: EditionView, ctx: SummaryContext, lead?: 'created' | 'updated' | 'applied' | 'linesSet'): string =>
  join([lead && ctx.t(`mcp.edition.${lead}`, { event: view.event, year: view.year }), editionBody(view, ctx)]);

export function listEventsSummary(view: Out<'list_events'>, ctx: SummaryContext): string {
  const { t } = ctx;
  if (view.events.length === 0) return t('mcp.events.none');
  return join([
    t('mcp.events.header', { count: view.events.length }),
    ...view.events.map((event) =>
      t(event.active ? 'mcp.events.line' : 'mcp.events.lineInactive', {
        name: event.name,
        editions: event.editions.length
          ? [...event.editions].sort((a, b) => b.year - a.year).map((e) => t('mcp.events.edition', { year: e.year, status: t(`enums.editionStatus.${e.status}`) })).join(', ')
          : t('mcp.events.noEditions'),
      }),
    ),
  ]);
}

export function historySummary(view: Out<'get_event_history'>, ctx: SummaryContext): string {
  const { t } = ctx;
  const f = formatters(ctx);
  const editions = view.editions
    .map((e) =>
      t('mcp.history.edition', {
        year: e.year,
        details: [t(`enums.editionStatus.${e.status as 'draft'}`), e.headcount !== null && t('mcp.history.headcount', { count: e.headcount }), e.orderAssumed && t('mcp.history.assumed')]
          .filter((x): x is string => typeof x === 'string')
          .join(', '),
      }),
    )
    .join('; ');
  return join([
    t('mcp.history.header', { event: view.event.name, editions }),
    ...view.categories.map((category) =>
      t('mcp.history.category', {
        category: category.category,
        // Editions without any order or consumption (a fresh draft) say nothing.
        years: category.totals
          .filter((total) => total.orderedLiters > 0 || total.consumedLiters !== null)
          .sort((a, b) => b.year - a.year)
          .map((total) => t('mcp.history.year', { year: total.year, ordered: f.litres(total.orderedLiters), consumed: total.consumedLiters === null ? t('mcp.history.notSettled') : f.litres(total.consumedLiters) }))
          .join('; '),
      }),
    ),
    t('mcp.history.hint'),
  ]);
}

export function assortmentSummary(view: Out<'list_assortment'>, ctx: SummaryContext): string {
  const { t } = ctx;
  const varieties = view.categories.flatMap((c) => c.varieties);
  return join([
    t('mcp.assortment.header', { categories: view.categories.length, varieties: varieties.length, articles: varieties.reduce((n, v) => n + v.articles.length, 0), suppliers: view.suppliers.length }),
    ...view.categories.map((c) =>
      t('mcp.assortment.category', { category: c.name, buffer: c.bufferPercent, varieties: c.varieties.length ? c.varieties.map((v) => v.name).join(', ') : t('mcp.assortment.noVarieties') }),
    ),
  ]);
}

export function suggestionSummary(view: Out<'suggest_order'>, ctx: SummaryContext): string {
  const { t } = ctx;
  const f = formatters(ctx);
  if (view.status === 'needsInput') {
    return join([
      t('mcp.suggestion.needsInput', { event: view.edition.event, year: view.edition.year, forecastId: view.forecastId }),
      ...view.missing.map((m) => t('mcp.suggestion.question', { question: m.question })),
      t('mcp.suggestion.needsInputNext'),
    ]);
  }
  const years = view.basis.years.join(', ');
  const basis = t(view.basis.source === 'event' ? 'mcp.suggestion.basisEvent' : 'mcp.suggestion.basisReference', { event: view.basis.event, years });
  return join([
    t('mcp.suggestion.header', { event: view.edition.event, year: view.edition.year, forecastId: view.forecastId, basis }),
    t('mcp.suggestion.notApplied'),
    ...view.lines.map((line) => {
      const perPackage = line.unitsPerPackage;
      return t('mcp.suggestion.line', {
        article: line.article.name,
        quantity: f.quantity(line.suggestedPackages, perPackage),
        packageLabel: line.packageLabel,
        current: line.currentPackages === null ? t('mcp.suggestion.currentNone') : f.quantity(line.currentPackages, perPackage),
      });
    }),
    view.categories.length > 0 && t('mcp.suggestion.categories'),
    ...view.categories.map((c) => t('mcp.suggestion.explanation', { text: c.explanation })),
    ...view.removed.map((r) =>
      r.movedTo.length
        ? t('mcp.suggestion.removed', { variety: r.variety, percent: f.number(r.sharePercent), to: r.movedTo.join(', ') })
        : t('mcp.suggestion.removedDropped', { variety: r.variety, percent: f.number(r.sharePercent) }),
    ),
    t('mcp.suggestion.next', { forecastId: view.forecastId }),
  ]);
}

export function pdfSummary(view: Out<'render_order_pdf'>, ctx: SummaryContext, ttlMinutes: number, timeZone: string): string {
  const { t, locale } = ctx;
  const until = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone }).format(new Date(view.expiresAt));
  return join([t('mcp.pdf.ready', { filename: view.filename, url: view.url }), t('mcp.pdf.validity', { minutes: ttlMinutes, until })]);
}

function invoiceBody(view: InvoiceView, ctx: SummaryContext): string {
  const { t } = ctx;
  const f = formatters(ctx);
  const unmatched = view.lines.filter((l) => l.status === 'unmatched');
  const discrepancies = view.validation.discrepancies;
  const next = unmatched.length
    ? t('mcp.invoice.nextUnmatched', { invoiceId: view.invoiceId })
    : discrepancies.length
      ? t('mcp.invoice.nextDiscrepancies', { invoiceId: view.invoiceId })
      : view.status === 'pending_review' && view.canApply
        ? t('mcp.invoice.nextApply', { invoiceId: view.invoiceId })
        : null;
  return join([
    t('mcp.invoice.header', {
      event: view.edition.event,
      year: view.edition.year,
      status: t(`enums.invoiceStatus.${view.status}`),
      lines: view.lines.length,
      linesTotal: f.money(view.validation.linesTotal),
      invoiceTotal: f.money(view.validation.invoiceTotal),
    }),
    discrepancies.length ? t('mcp.invoice.discrepancies', { count: discrepancies.length }) : t('mcp.invoice.valid'),
    ...discrepancies.map((d) => t('mcp.invoice.discrepancy', { message: d.message })),
    unmatched.length > 0 && t('mcp.invoice.unmatched', { count: unmatched.length }),
    ...unmatched.map((line) => {
      const parts = [
        line.candidates.length
          ? t('mcp.invoice.candidates', { list: line.candidates.map((c) => t('mcp.invoice.candidate', { name: c.name, packageLabel: c.packageLabel })).join(', ') })
          : t('mcp.invoice.noCandidates'),
        line.candidateVarieties.length > 0 && t('mcp.invoice.varieties', { list: line.candidateVarieties.map((v) => v.name).join(', ') }),
      ].filter((x): x is string => typeof x === 'string');
      return t('mcp.invoice.unmatchedLine', { index: line.lineIndex, description: line.description, candidates: parts.join('; ') });
    }),
    view.consumptionPreview.length > 0 && t('mcp.invoice.previewHeader'),
    ...view.consumptionPreview.map((p) =>
      t('mcp.invoice.previewLine', { article: p.article, quantity: f.bottles(p.units), ordered: f.bottles(p.orderedUnits) }) + (p.soldOut ? `; ${t('mcp.invoice.previewSoldOut')}` : ''),
    ),
    next,
  ]);
}

export const invoiceSummary = (view: InvoiceView, ctx: SummaryContext): string => invoiceBody(view, ctx);

export function appliedInvoiceSummary(view: Out<'apply_invoice'>, ctx: SummaryContext): string {
  const { t } = ctx;
  return join([t('mcp.invoice.applied', { event: view.edition.event, year: view.edition.year }), editionBody(view.edition, ctx)]);
}

export function upsertSummary(entity: 'category' | 'variety' | 'article' | 'supplier' | 'event', result: { created: boolean; entity: { name: string } }, ctx: SummaryContext): string {
  const { t } = ctx;
  return t(result.created ? 'mcp.upsert.created' : 'mcp.upsert.updated', { entity: t(`mcp.upsert.entity.${entity}`), name: result.entity.name });
}
