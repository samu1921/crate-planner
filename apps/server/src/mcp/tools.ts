/**
 * Tool handlers: one service call per tool (the service layer does authorisation, validation and auditing), the
 * result parsed through the tool's output schema (which also strips anything the schema does not name), and a
 * summary in the user's locale. Registered from the `TOOLS` table in `server.ts`.
 */
import type { z } from 'zod';
import type { Db } from '../db/client.js';
import type { McpAuth } from '../oauth/verify.js';
import { renderOrderPdf, storeDocumentLink } from '../pdf/render.js';
import * as services from '../services/index.js';
import { loadClub } from '../services/catalog.js';
import { TOOLS, type ToolName } from './contract.js';
import {
  appliedInvoiceSummary,
  assortmentSummary,
  editionSummary,
  historySummary,
  invoiceSummary,
  listEventsSummary,
  pdfSummary,
  suggestionSummary,
  upsertSummary,
  type Out,
  type SummaryContext,
} from './summaries.js';

export interface ToolContext extends SummaryContext {
  db: Db;
  auth: McpAuth;
  publicUrl: string;
  gotenbergUrl: string;
  pdfLinkTtlMinutes: number;
}

type Input<K extends ToolName> = z.output<(typeof TOOLS)[K]['inputSchema']>;
export interface ToolResult {
  view: unknown;
  summary: string;
}
type Impl<K extends ToolName> = (ctx: ToolContext, input: Input<K>) => Promise<ToolResult>;

/** Parses a service view with the tool's output schema: the shape the client is promised, and nothing else. */
const shaped = <K extends ToolName>(name: K, raw: unknown): Out<K> => TOOLS[name].outputSchema.parse(raw) as Out<K>;

export const IMPLS: { [K in ToolName]: Impl<K> } = {
  list_events: async (ctx, input) => {
    const view = shaped('list_events', await services.listEvents(ctx.db, ctx.auth, input));
    return { view, summary: listEventsSummary(view, ctx) };
  },
  get_event_history: async (ctx, input) => {
    const view = shaped('get_event_history', await services.getEventHistory(ctx.db, ctx.auth, input));
    return { view, summary: historySummary(view, ctx) };
  },
  get_edition: async (ctx, input) => {
    const view = shaped('get_edition', await services.getEdition(ctx.db, ctx.auth, input));
    return { view, summary: editionSummary(view, ctx) };
  },
  list_assortment: async (ctx, input) => {
    const view = shaped('list_assortment', await services.listAssortment(ctx.db, ctx.auth, input));
    return { view, summary: assortmentSummary(view, ctx) };
  },
  create_edition: async (ctx, input) => {
    const view = shaped('create_edition', await services.createEdition(ctx.db, ctx.auth, input));
    return { view, summary: editionSummary(view, ctx, 'created') };
  },
  update_edition: async (ctx, input) => {
    const view = shaped('update_edition', await services.updateEdition(ctx.db, ctx.auth, input));
    return { view, summary: editionSummary(view, ctx, 'updated') };
  },
  suggest_order: async (ctx, input) => {
    const view = shaped('suggest_order', await services.suggestOrder(ctx.db, ctx.auth, input));
    return { view, summary: suggestionSummary(view, ctx) };
  },
  apply_suggestion: async (ctx, input) => {
    const view = shaped('apply_suggestion', await services.applySuggestion(ctx.db, ctx.auth, input));
    return { view, summary: editionSummary(view, ctx, 'applied') };
  },
  set_order_lines: async (ctx, input) => {
    const view = shaped('set_order_lines', await services.setOrderLines(ctx.db, ctx.auth, input));
    return { view, summary: editionSummary(view, ctx, 'linesSet') };
  },
  render_order_pdf: async (ctx, input) => {
    const edition = await services.resolveEdition(ctx.db, ctx.auth.clubId, input.edition);
    const locale = input.locale ?? ctx.auth.locale;
    const rendered = await renderOrderPdf({ db: ctx.db, gotenbergUrl: ctx.gotenbergUrl }, ctx.auth, edition.id, locale);
    const link = await storeDocumentLink({ db: ctx.db, publicUrl: ctx.publicUrl }, ctx.auth, edition.id, locale, rendered, ctx.pdfLinkTtlMinutes);
    const view = shaped('render_order_pdf', { url: link.url, filename: rendered.filename, expiresAt: link.expiresAt.toISOString(), locale });
    const club = await loadClub(ctx.db, ctx.auth.clubId);
    return { view, summary: pdfSummary(view, ctx, ctx.pdfLinkTtlMinutes, club.timezone) };
  },
  record_invoice: async (ctx, input) => {
    const view = shaped('record_invoice', await services.recordInvoice(ctx.db, ctx.auth, input));
    return { view, summary: invoiceSummary(view, ctx) };
  },
  confirm_invoice_mapping: async (ctx, input) => {
    const view = shaped('confirm_invoice_mapping', await services.confirmInvoiceMapping(ctx.db, ctx.auth, input));
    return { view, summary: invoiceSummary(view, ctx) };
  },
  apply_invoice: async (ctx, input) => {
    const view = shaped('apply_invoice', await services.applyInvoice(ctx.db, ctx.auth, input));
    return { view, summary: appliedInvoiceSummary(view, ctx) };
  },
  upsert_category: async (ctx, input) => {
    const view = shaped('upsert_category', await services.upsertCategory(ctx.db, ctx.auth, input));
    return { view, summary: upsertSummary('category', view, ctx) };
  },
  upsert_variety: async (ctx, input) => {
    const view = shaped('upsert_variety', await services.upsertVariety(ctx.db, ctx.auth, input));
    return { view, summary: upsertSummary('variety', view, ctx) };
  },
  upsert_article: async (ctx, input) => {
    const view = shaped('upsert_article', await services.upsertArticle(ctx.db, ctx.auth, input));
    return { view, summary: upsertSummary('article', view, ctx) };
  },
  upsert_supplier: async (ctx, input) => {
    const view = shaped('upsert_supplier', await services.upsertSupplier(ctx.db, ctx.auth, input));
    return { view, summary: upsertSummary('supplier', view, ctx) };
  },
  upsert_event: async (ctx, input) => {
    const view = shaped('upsert_event', await services.upsertEvent(ctx.db, ctx.auth, input));
    return { view, summary: upsertSummary('event', view, ctx) };
  },
};
