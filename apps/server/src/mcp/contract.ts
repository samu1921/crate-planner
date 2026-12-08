/**
 * MCP tool contract of crate-planner (Phase 0). Tool names, descriptions, annotations, required scope and the
 * zod input/output schemas. Handlers (Phase 4) are registered from this table and must not change it.
 *
 * Conventions for every tool:
 * - Inputs referencing entities take a `Ref`: the uuid, or the exact name (case-insensitive). An ambiguous or
 *   unknown name is a tool error (`isError: true`) listing the candidates, so Claude can ask or retry.
 * - Results: `structuredContent` conforming to `outputSchema`, plus one text block with a short summary in the
 *   user's locale (and, per the spec, the serialised JSON in a second text block for older clients).
 * - Errors: `isError: true`, text `"<code>: <what went wrong>. <what to do next>"`; `code` matches the REST
 *   error codes (docs/plan/api-contract.md).
 * - Every tool declares `title`, `readOnlyHint` and `destructiveHint` (required by Claude connector review).
 *   No tool deletes entities in v1, but `set_order_lines` can drop order lines and `record_invoice` replaces a stored
 *   invoice, so those two set `destructiveHint: true`; every other tool is false. Overwriting tools set
 *   `idempotentHint` where repeating the call yields the same state.
 * - Scope `club:read` tools are offered to every role; `club:write` tools only when the token has that scope
 *   and the user's current role is admin or editor (checked on every request, not only at consent).
 */
import { z } from 'zod';

export const SCOPES = { read: 'club:read', write: 'club:write' } as const;
export type Scope = (typeof SCOPES)[keyof typeof SCOPES];

// ---------------------------------------------------------------------------------------------------------------
// Shared input pieces
// ---------------------------------------------------------------------------------------------------------------

const ref = (what: string) => z.string().trim().min(1).max(200).describe(`${what}: uuid or exact name (case-insensitive)`);
const locale = z.enum(['de', 'en']).describe('Language of the document / summary; default: the user\'s preferred locale');
const isoDate = z.iso.date().describe('YYYY-MM-DD');
/** Local wall-clock time in the club's time zone, e.g. "2026-12-11T16:00"; an offset is accepted too. */
const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?$/)
  .describe('Local date and time in the club\'s time zone, e.g. "2026-12-11T16:00"');

export const editionRef = z
  .object({
    editionId: z.uuid().optional(),
    event: ref('Event').optional(),
    year: z.number().int().min(2000).max(2100).optional(),
  })
  .refine((v) => v.editionId !== undefined || (v.event !== undefined && v.year !== undefined), {
    message: 'Give editionId, or event and year',
  })
  .describe('The edition: { editionId } or { event: "Weihnachtsfeier", year: 2026 }');

const editionFacts = {
  eventDate: isoDate.nullable().optional(),
  handover: z.enum(['delivery', 'pickup']).optional().describe('delivery = store delivers to the location; pickup = club collects at the store'),
  handoverAt: localDateTime.nullable().optional().describe('Delivery or pickup date and time'),
  returnAt: localDateTime.nullable().optional().describe('Collection of empties / return of unopened crates'),
  location: z.string().max(500).nullable().optional().describe('Location incl. address, multi-line allowed'),
  invoiceRecipient: z.string().max(500).nullable().optional(),
  contactName: z.string().max(200).nullable().optional().describe('Contact person on site'),
  contactPhone: z.string().max(100).nullable().optional(),
  ordererName: z.string().max(200).nullable().optional(),
  ordererPhone: z.string().max(100).nullable().optional(),
  ordererEmail: z.email().nullable().optional(),
  headcount: z.number().int().positive().nullable().optional().describe('Expected number of guests, if known'),
  notes: z.string().max(2000).nullable().optional().describe('Free text printed on the order PDF'),
  supplier: ref('Supplier').optional().describe('Defaults to the event\'s default supplier'),
};

const invoiceLine = z.object({
  supplierArticleNo: z.string().max(50).nullable().optional().describe('Article number as printed, e.g. "536"'),
  description: z.string().min(1).max(300).describe('Article text as printed, e.g. "Kaiser Export"'),
  quantity: z.number().positive().describe('Packages when the hint names a package ("20 x 0,50 l"), otherwise bottles'),
  packageHint: z.string().max(100).nullable().optional().describe('Package text as printed: "20 x 0,50 l", "0,50 l", "Pet 12 x 1,00 l"'),
  unitPrice: z.number().describe('Price per quantity unit in EUR, e.g. 18.49'),
  lineTotal: z.number().describe('Line total in EUR as printed'),
});

// ---------------------------------------------------------------------------------------------------------------
// Shared output pieces
// ---------------------------------------------------------------------------------------------------------------

const named = { id: z.uuid(), name: z.string() };
const editionSummary = z.object({
  editionId: z.uuid(),
  event: z.string(),
  year: z.number(),
  eventDate: z.string().nullable(),
  status: z.enum(['draft', 'ordered', 'delivered', 'settled']),
  orderNumber: z.string().nullable(),
  version: z.number(),
});
const orderLineOut = z.object({
  orderLineId: z.uuid(),
  article: z.object(named),
  supplierArticleNo: z.string().nullable(),
  variety: z.object(named),
  category: z.object(named),
  packageLabel: z.string().describe('e.g. "20 × 0,5 l"'),
  unitsPerPackage: z.number(),
  volumeMl: z.number(),
  suggestedPackages: z.number().nullable(),
  orderedPackages: z.number(),
  consumedUnits: z.number().nullable(),
  soldOut: z.boolean(),
  manualOverride: z.boolean(),
  note: z.string().nullable().optional().describe('Free remark on the line (internal, not printed on the order PDF)'),
  origin: z.enum(['suggestion', 'manual', 'invoice', 'assumed']),
  explanation: z.string().nullable().describe('Forecast explanation in the user\'s locale, if forecast'),
});
const editionOut = editionSummary.extend({
  eventId: z.uuid().optional().describe('The event this edition belongs to'),
  handover: z.enum(['delivery', 'pickup']),
  handoverAt: z.string().nullable().describe('Local time, club time zone'),
  returnAt: z.string().nullable(),
  location: z.string().nullable(),
  invoiceRecipient: z.string().nullable(),
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  ordererName: z.string().nullable(),
  ordererPhone: z.string().nullable(),
  ordererEmail: z.string().nullable(),
  headcount: z.number().nullable(),
  notes: z.string().nullable(),
  orderDate: z.string().nullable(),
  orderAssumed: z.boolean(),
  supplier: z.object(named),
  lines: z.array(orderLineOut),
  invoice: z.object({ invoiceId: z.uuid(), status: z.enum(['pending_review', 'applied']), canApply: z.boolean() }).nullable(),
});
const upsertOut = <T extends z.ZodType>(entity: T) => z.object({ created: z.boolean(), entity });

const missingOut = z.object({
  kind: z.enum(['initialShareRequired', 'categoryDemandUnknown', 'noHistory']),
  category: z.string().nullable(),
  varieties: z.array(z.string()),
  question: z.string().describe('What to ask the user, in their locale'),
});

const lineMatchOut = z.object({
  lineIndex: z.number(),
  description: z.string(),
  status: z.enum(['matched', 'unmatched', 'deposit']),
  via: z.enum(['alias', 'articleNo', 'fuzzy', 'confirmed']).nullable(),
  article: z.object(named).nullable(),
  units: z.number().nullable().describe('Bottles this line contributes'),
  candidates: z.array(z.object({ articleId: z.uuid(), name: z.string(), packageLabel: z.string(), score: z.number() })),
  candidateVarieties: z.array(z.object(named)),
});
const invoiceOut = z.object({
  invoiceId: z.uuid(),
  edition: editionSummary,
  status: z.enum(['pending_review', 'applied']),
  validation: z.object({
    ok: z.boolean(),
    discrepancies: z.array(z.object({ kind: z.string(), lineIndex: z.number().nullable(), message: z.string() })),
    linesTotal: z.number(),
    invoiceTotal: z.number(),
  }),
  lines: z.array(lineMatchOut),
  unmatchedCount: z.number(),
  canApply: z.boolean().describe('true when all lines are matched and there are no discrepancies'),
  consumptionPreview: z.array(z.object({ article: z.string(), units: z.number(), orderedUnits: z.number(), soldOut: z.boolean() })),
});

// ---------------------------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------------------------

export interface ToolContract {
  title: string;
  description: string;
  scope: Scope;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint?: boolean; openWorldHint: boolean };
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
}

const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export const TOOLS = {
  list_events: {
    title: 'List events',
    scope: SCOPES.read,
    annotations: read,
    description:
      'Lists the club\'s recurring events (e.g. Herbstkonzert, Weihnachtsfeier) with their editions per year and status. ' +
      'Start here to find the event and year the user means.',
    inputSchema: z.object({ includeInactive: z.boolean().default(false) }),
    outputSchema: z.object({
      events: z.array(
        z.object({
          ...named,
          active: z.boolean(),
          referenceEvent: z.string().nullable(),
          editions: z.array(editionSummary),
        }),
      ),
    }),
  },

  get_event_history: {
    title: 'Get consumption history of an event',
    scope: SCOPES.read,
    annotations: read,
    description:
      'Ordered vs. actually consumed (billed) quantities per category and variety for each past edition of an event, in litres and bottles, ' +
      'with sold-out flags. Use it to answer "how much beer did we drink at the Weihnachtsfeier?" or to explain a suggestion. ' +
      'Orders marked assumed=true were reconstructed, not known.',
    inputSchema: z.object({ event: ref('Event'), maxEditions: z.number().int().min(1).max(20).default(5) }),
    outputSchema: z.object({
      event: z.object(named),
      editions: z.array(z.object({ editionId: z.uuid(), year: z.number(), status: z.string(), headcount: z.number().nullable(), orderAssumed: z.boolean() })),
      categories: z.array(
        z.object({
          category: z.string(),
          totals: z.array(z.object({ year: z.number(), orderedLiters: z.number(), consumedLiters: z.number().nullable() })),
          varieties: z.array(
            z.object({
              variety: z.string(),
              cells: z.array(
                z.object({
                  year: z.number(),
                  orderedUnits: z.number(),
                  consumedUnits: z.number().nullable(),
                  orderedLiters: z.number(),
                  consumedLiters: z.number().nullable(),
                  soldOut: z.boolean(),
                }),
              ),
            }),
          ),
        }),
      ),
    }),
  },

  get_edition: {
    title: 'Get edition',
    scope: SCOPES.read,
    annotations: read,
    description:
      'Key facts (dates, location, contacts, headcount, status, order number) and order lines (suggested, ordered, consumed) of one edition, ' +
      'plus its invoice status. Example input: { "event": "Weihnachtsfeier", "year": 2026 }.',
    inputSchema: z.object({ edition: editionRef }),
    outputSchema: editionOut,
  },

  list_assortment: {
    title: 'List assortment',
    scope: SCOPES.read,
    annotations: read,
    description:
      'Categories (demand pools with buffer %), their varieties (with substitutes) and the supplier articles of each variety ' +
      '(article no., bottle size, bottles per package), plus suppliers. Use it to resolve what the user means by "orange juice" or "Cola Zero".',
    inputSchema: z.object({ includeInactive: z.boolean().default(false), supplier: ref('Supplier').optional() }),
    outputSchema: z.object({
      suppliers: z.array(z.object({ ...named, contactPerson: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), address: z.string().nullable() })),
      categories: z.array(
        z.object({
          ...named,
          bufferPercent: z.number(),
          varieties: z.array(
            z.object({
              ...named,
              active: z.boolean(),
              substitute: z.object({ variety: z.string(), factor: z.number() }).nullable(),
              articles: z.array(
                z.object({
                  ...named,
                  supplier: z.string(),
                  supplierArticleNo: z.string().nullable(),
                  volumeMl: z.number(),
                  unitsPerPackage: z.number(),
                  packageLabel: z.string(),
                  customPackageLabel: z.string().nullable().optional(),
                  active: z.boolean(),
                }),
              ),
            }),
          ),
        }),
      ),
    }),
  },

  create_edition: {
    title: 'Create edition',
    scope: SCOPES.write,
    annotations: write,
    description:
      'Creates a new edition (status draft) of an existing event for a year. Location, invoice recipient, contact, handover type and supplier ' +
      'are prefilled from the previous edition, else from the event defaults; anything given here overrides them. Creates no order lines: ' +
      'call suggest_order next. Times are local to the club ("2026-12-11T16:00"). ' +
      'Example: { "event": "Weihnachtsfeier", "year": 2026, "handoverAt": "2026-12-11T16:00" }. Fails with editionExists if the year exists.',
    inputSchema: z.object({ event: ref('Event'), year: z.number().int().min(2000).max(2100), ...editionFacts }),
    outputSchema: editionOut,
  },

  update_edition: {
    title: 'Update edition',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description:
      'Changes key facts or the status of an edition. Only given fields change; null clears a field. Status moves: draft → ordered ' +
      '(sets order date to today and generates the order number if missing), ordered → delivered, and any other change between draft, ordered and delivered; "settled" is only ' +
      'reached through apply_invoice and cannot be left again. Pass expectedVersion from get_edition to avoid overwriting a concurrent change (versionConflict).',
    inputSchema: z.object({
      edition: editionRef,
      expectedVersion: z.number().int().optional(),
      status: z.enum(['draft', 'ordered', 'delivered']).optional(),
      orderNumber: z.string().max(50).nullable().optional(),
      orderDate: isoDate.nullable().optional(),
      ...editionFacts,
    }),
    outputSchema: editionOut,
  },

  suggest_order: {
    title: 'Suggest order quantities',
    scope: SCOPES.read,
    annotations: read,
    description:
      'Forecasts packages per article for an edition from billed consumption of past editions (weighted, newest first; sold-out years raised; ' +
      'scaled by headcount; + category buffer; rounded up to full packages). Does NOT change the order: show the result to the user, then call ' +
      'apply_suggestion with the returned forecastId. The starting assortment is the edition\'s current lines, else the latest edition\'s. ' +
      'Assortment changes: remove varieties, add varieties (optionally with an article), swap the article of a variety. ' +
      'If status is "needsInput", ask the user the listed questions (e.g. the expected share of a new variety, or a fixed quantity) and call again ' +
      'with initialSharePercent or manualPackages — never invent these numbers. ' +
      'Example ("like last year, no rosé, add orange juice, ~10 % more people"): ' +
      '{ "edition": { "event": "Weihnachtsfeier", "year": 2026 }, "demandFactor": 1.1, "remove": ["Wein rosé"], "add": [{ "variety": "Orangensaft" }] }.',
    inputSchema: z.object({
      edition: editionRef,
      headcount: z.number().int().positive().nullable().optional().describe('Target headcount; defaults to the edition\'s headcount'),
      demandFactor: z.number().min(0.1).max(5).optional().describe('Relative change without absolute headcounts, e.g. 1.1 for ~10 % more people'),
      remove: z.array(ref('Variety')).default([]),
      add: z
        .array(
          z.object({
            variety: ref('Variety'),
            article: ref('Article').optional().describe('Default: the variety\'s most recently used active article of the edition\'s supplier'),
            initialSharePercent: z.number().min(0).max(100).optional(),
            manualPackages: z.number().int().min(0).optional(),
          }),
        )
        .default([]),
      swap: z.array(z.object({ variety: ref('Variety'), article: ref('Article') })).default([]).describe('Different brand or package for a variety'),
      bufferPercent: z.record(z.string(), z.number().min(0).max(500)).optional().describe('Per-category buffer override, keyed by category name or id'),
      historyCount: z.number().int().min(1).max(10).optional(),
      basedOnEvent: ref('Event').optional().describe('Use another event\'s history instead (default: own history, else the reference event)'),
    }),
    outputSchema: z.object({
      forecastId: z.uuid(),
      edition: editionSummary,
      status: z.enum(['ok', 'needsInput']),
      basis: z.object({ source: z.enum(['event', 'reference']), event: z.string(), years: z.array(z.number()) }),
      categories: z.array(z.object({ category: z.string(), targetLiters: z.number(), explanation: z.string() })),
      lines: z.array(
        z.object({
          article: z.object(named),
          variety: z.string(),
          category: z.string(),
          packageLabel: z.string(),
          unitsPerPackage: z.number().int().describe('Bottles per package; 1 = ordered by the bottle (wine)'),
          suggestedPackages: z.number(),
          currentPackages: z.number().nullable().describe('Currently ordered in this edition, if any'),
          explanation: z.string(),
        }),
      ),
      removed: z.array(z.object({ variety: z.string(), sharePercent: z.number(), movedTo: z.array(z.string()) })),
      missing: z.array(missingOut),
    }),
  },

  apply_suggestion: {
    title: 'Apply order suggestion',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description:
      'Writes a forecast from suggest_order into the edition\'s order lines. Lines the user changed by hand (manualOverride) are kept unless ' +
      'overwriteManual is true. Lines of articles not in the forecast are removed unless keepOthers is true. ' +
      'Optional adjustments override single articles. Only for draft editions (else editionNotDraft).',
    inputSchema: z.object({
      forecastId: z.uuid(),
      overwriteManual: z.boolean().default(false),
      keepOthers: z.boolean().default(false),
      adjustments: z.array(z.object({ article: ref('Article'), packages: z.number().int().min(0) })).default([]),
    }),
    outputSchema: editionOut,
  },

  set_order_lines: {
    title: 'Set order lines',
    scope: SCOPES.write,
    annotations: { ...write, destructiveHint: true, idempotentHint: true },
    description:
      'Manually sets ordered packages per article. mode "merge" (default) changes only the listed articles (packages 0 removes the line); ' +
      '"replace" makes the list the complete order. Changed lines get manualOverride=true. Wine and other articles with 1 bottle per ' +
      'package are counted in bottles. Example: { "edition": { "event": "Herbstkonzert", "year": 2026 }, "lines": [{ "article": "Kaiser Export", "packages": 12 }] }.',
    inputSchema: z.object({
      edition: editionRef,
      mode: z.enum(['merge', 'replace']).default('merge'),
      lines: z.array(z.object({ article: ref('Article'), packages: z.number().int().min(0), note: z.string().max(200).nullable().optional() })).min(1),
    }),
    outputSchema: editionOut,
  },

  render_order_pdf: {
    title: 'Render order PDF',
    scope: SCOPES.read,
    annotations: { ...read, idempotentHint: false },
    description:
      'Renders the one-page order PDF for the store (key facts, line table, notes) and returns a short-lived download link. ' +
      'Give the link to the user as is. Renders the current state, also for drafts.',
    inputSchema: z.object({ edition: editionRef, locale: locale.optional() }),
    outputSchema: z.object({ url: z.url(), filename: z.string(), expiresAt: z.string(), locale: z.enum(['de', 'en']) }),
  },

  record_invoice: {
    title: 'Record invoice',
    scope: SCOPES.write,
    annotations: { ...write, destructiveHint: true, idempotentHint: true },
    description:
      'Records the store\'s invoice for an edition from structured lines you read from the document (photo/PDF): one entry per printed line, ' +
      'numbers as printed. The same article may appear twice (crates and single bottles). Deposit (Pfand) lines may be included. ' +
      'Validates arithmetic, matches lines to articles (learned aliases, article no., name) and returns discrepancies and unmatched lines ' +
      'with candidates. Nothing is applied while lines are unmatched or discrepancies exist; then resolve with confirm_invoice_mapping ' +
      '(ask the user if unsure) and call apply_invoice. With apply=true it applies immediately when everything is clean. ' +
      'Recording again replaces the previous invoice of the edition. ' +
      'Example line: { "supplierArticleNo": "536", "description": "Kaiser Export", "packageHint": "20 x 0,50 l", "quantity": 2, "unitPrice": 18.49, "lineTotal": 36.98 }.',
    inputSchema: z.object({
      edition: editionRef,
      supplier: ref('Supplier').optional().describe('Default: the edition\'s supplier'),
      invoiceNo: z.string().max(50).nullable().optional(),
      invoiceDate: isoDate.nullable().optional(),
      lines: z.array(invoiceLine).min(1).max(200),
      total: z.number().describe('Invoice grand total in EUR as printed'),
      apply: z.boolean().default(false),
    }),
    outputSchema: invoiceOut,
  },

  confirm_invoice_mapping: {
    title: 'Confirm invoice line mapping',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description:
      'Maps unmatched (or wrongly matched) invoice lines to articles and remembers the mapping for future invoices (learning). ' +
      'Map to an existing article, or create a new article for a product the store substituted. ' +
      'Example: { "invoiceId": "…", "mappings": [{ "lineIndex": 3, "article": "Frucade Cola Mix" }] }.',
    inputSchema: z.object({
      invoiceId: z.uuid(),
      mappings: z
        .array(
          z
            .object({
              lineIndex: z.number().int().min(0),
              article: ref('Article').optional(),
              newArticle: z
                .object({
                  variety: ref('Variety'),
                  name: z.string().min(1).max(200),
                  supplierArticleNo: z.string().max(50).nullable().optional(),
                  volumeMl: z.number().int().min(1).max(100000),
                  unitsPerPackage: z.number().int().min(1).max(1000),
                  packageLabel: z.string().max(50).nullable().optional(),
                })
                .optional(),
            })
            .refine((m) => (m.article === undefined) !== (m.newArticle === undefined), { message: 'Give either article or newArticle' }),
        )
        .min(1),
      rememberAlias: z.boolean().default(true),
    }),
    outputSchema: invoiceOut,
  },

  apply_invoice: {
    title: 'Apply invoice',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description:
      'Writes consumption from a recorded invoice into the edition: bottles per article (order lines are created for invoiced articles that ' +
      'were not ordered), sold-out where everything ordered was consumed, status settled. Re-applying replaces, never adds. ' +
      'Refused with invoiceUnmatched while lines are unmatched; refused with invoiceDiscrepancies unless force=true (ask the user first).',
    inputSchema: z.object({ invoiceId: z.uuid(), force: z.boolean().default(false) }),
    outputSchema: invoiceOut.extend({ edition: editionOut }),
  },

  upsert_category: {
    title: 'Create or update category',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description: 'Creates a category (demand pool, e.g. "Saft") or updates it, matched by id or else by name. Example: { "name": "Saft", "bufferPercent": 25 }.',
    inputSchema: z.object({ id: z.uuid().optional(), name: z.string().min(1).max(100), bufferPercent: z.number().int().min(0).max(500).optional(), sortOrder: z.number().int().optional() }),
    outputSchema: upsertOut(z.object({ ...named, bufferPercent: z.number() })),
  },

  upsert_variety: {
    title: 'Create or update variety',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description:
      'Creates or updates a variety (what people drink, independent of brand and bottle size, e.g. "Orangensaft" in category "Saft"), matched by id ' +
      'or else by name. substitute: the variety that takes over its demand when it is not ordered (× substituteFactor, default 1.0).',
    inputSchema: z.object({
      id: z.uuid().optional(),
      name: z.string().min(1).max(100),
      category: ref('Category').optional().describe('Required when creating'),
      substitute: ref('Variety').nullable().optional(),
      substituteFactor: z.number().min(0).max(5).optional(),
      active: z.boolean().optional(),
      sortOrder: z.number().int().optional().describe('Position within its category (ascending)'),
    }),
    outputSchema: upsertOut(z.object({ ...named, category: z.string(), substitute: z.string().nullable(), substituteFactor: z.number(), active: z.boolean() })),
  },

  upsert_article: {
    title: 'Create or update article',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description:
      'Creates or updates a supplier article (what is ordered and invoiced), matched by id, else by supplier + article no., else by supplier + name. ' +
      'Example: { "supplier": "Getränke Muster", "variety": "Orangensaft", "name": "Granini Orange", "volumeMl": 1000, "unitsPerPackage": 6 }.',
    inputSchema: z.object({
      id: z.uuid().optional(),
      supplier: ref('Supplier').optional().describe('Required when creating'),
      variety: ref('Variety').optional().describe('Required when creating'),
      name: z.string().min(1).max(200),
      supplierArticleNo: z.string().max(50).nullable().optional(),
      volumeMl: z.number().int().min(1).max(100000).optional().describe('Required when creating'),
      unitsPerPackage: z.number().int().min(1).max(1000).optional().describe('Required when creating; 1 for bottles ordered singly (wine)'),
      packageLabel: z.string().max(50).nullable().optional(),
      active: z.boolean().optional(),
    }),
    outputSchema: upsertOut(
      z.object({ ...named, supplier: z.string(), variety: z.string(), supplierArticleNo: z.string().nullable(), volumeMl: z.number(), unitsPerPackage: z.number(), packageLabel: z.string(), customPackageLabel: z.string().nullable().optional(), active: z.boolean() }),
    ),
  },

  upsert_supplier: {
    title: 'Create or update supplier',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description: 'Creates or updates a drinks supplier, matched by id or else by name.',
    inputSchema: z.object({
      id: z.uuid().optional(),
      name: z.string().min(1).max(200),
      contactPerson: z.string().max(200).nullable().optional(),
      phone: z.string().max(100).nullable().optional(),
      email: z.email().nullable().optional(),
      address: z.string().max(500).nullable().optional(),
    }),
    outputSchema: upsertOut(z.object({ ...named, contactPerson: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), address: z.string().nullable() })),
  },

  upsert_event: {
    title: 'Create or update event',
    scope: SCOPES.write,
    annotations: { ...write, idempotentHint: true },
    description:
      'Creates or updates a recurring event, matched by id or else by name. A new event without history should name a referenceEvent ' +
      '(e.g. a new summer party based on the Herbstkonzert); forecasts then scale that event\'s consumption by headcount.',
    inputSchema: z.object({
      id: z.uuid().optional(),
      name: z.string().min(1).max(200),
      defaultLocation: z.string().max(500).nullable().optional(),
      defaultInvoiceRecipient: z.string().max(500).nullable().optional(),
      defaultContactName: z.string().max(200).nullable().optional(),
      defaultContactPhone: z.string().max(100).nullable().optional(),
      defaultHandover: z.enum(['delivery', 'pickup']).optional(),
      defaultSupplier: ref('Supplier').nullable().optional(),
      referenceEvent: ref('Event').nullable().optional(),
      active: z.boolean().optional(),
    }),
    outputSchema: upsertOut(z.object({ ...named, referenceEvent: z.string().nullable(), defaultSupplier: z.string().nullable(), active: z.boolean() })),
  },
} satisfies Record<string, ToolContract>;

export type ToolName = keyof typeof TOOLS;
