/**
 * Shared domain contract of crate-planner (Phase 0).
 *
 * Pure data types used by the forecast engine, the invoice pipeline, the server (REST + MCP) and the web UI.
 * Conventions:
 * - Volumes are integer millilitres (`volumeMl`), never floating litres. Litres are a display concern.
 * - Money is integer cents (`…Cents`). External inputs with decimals are converted at the boundary.
 * - Ids are UUID strings. Years are calendar years of the edition.
 * - Nothing here is translated: enums and codes are rendered by the UI / PDF / MCP layer via i18n.
 */

export type Id = string;
export type Locale = 'de' | 'en';
export const LOCALES = ['de', 'en'] as const satisfies readonly Locale[];
export const DEFAULT_LOCALE: Locale = 'de';

export type Role = 'admin' | 'editor' | 'viewer';
export const ROLES = ['admin', 'editor', 'viewer'] as const satisfies readonly Role[];

/** draft → ordered → delivered → settled. Settled means consumption was recorded from the invoice. */
export type EditionStatus = 'draft' | 'ordered' | 'delivered' | 'settled';
export const EDITION_STATUSES = ['draft', 'ordered', 'delivered', 'settled'] as const satisfies readonly EditionStatus[];

/** How the goods change hands: the store delivers to the location, or the club picks them up at the store. */
export type Handover = 'delivery' | 'pickup';

/** Where an order line's quantity came from. */
export type OrderLineOrigin =
  /** taken over from a forecast (`suggested_packages` = `ordered_packages` at that time) */
  | 'suggestion'
  /** entered or changed by a person */
  | 'manual'
  /** created when an invoice listed an article that was not ordered (e.g. a substitution by the store) */
  | 'invoice'
  /** historical order reconstructed from assumptions (seed: Weihnachtsfeier 2025) */
  | 'assumed';

// ---------------------------------------------------------------------------------------------------------------
// Assortment (the parts of it the domain functions need)
// ---------------------------------------------------------------------------------------------------------------

export interface CategoryInfo {
  id: Id;
  name: string;
  /** Safety margin added to the category demand, in percent (default 25). */
  bufferPercent: number;
}

export interface VarietyInfo {
  id: Id;
  categoryId: Id;
  name: string;
  /** When this variety is dropped, its share goes to the substitute (× factor) instead of being spread. */
  substituteVarietyId: Id | null;
  /** Default 1.0. 0.8 = 80 % of the dropped share moves to the substitute, the rest is not re-ordered. */
  substituteFactor: number;
  active: boolean;
}

export interface ArticleInfo {
  id: Id;
  supplierId: Id;
  varietyId: Id;
  supplierArticleNo: string | null;
  name: string;
  /** Content of one bottle/can, e.g. 500 */
  volumeMl: number;
  /** Bottles per package: 20, 24, 12 … or 1 for articles ordered by the bottle (wine). */
  unitsPerPackage: number;
  /** Free label, e.g. "20 × 0.5 l"; generated from the numbers when empty. */
  packageLabel: string | null;
  active: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Forecast engine
// ---------------------------------------------------------------------------------------------------------------

/** Consumption of one variety in one past edition (already normalised to millilitres). */
export interface VarietyObservation {
  varietyId: Id;
  consumedMl: number;
  /** True if any order line of this variety was sold out: the observation is a lower bound. */
  soldOut: boolean;
}

/** One settled past edition as forecast input. Unsettled editions are never passed in. */
export interface HistoryEdition {
  editionId: Id;
  eventId: Id;
  year: number;
  /** ISO date (YYYY-MM-DD) or null; used only for ordering when two editions share a year. */
  eventDate: string | null;
  headcount: number | null;
  observations: VarietyObservation[];
}

export interface ForecastParams {
  /** How many of the newest editions to use (default 3). */
  historyCount: number;
  /** Weights, newest first (default [3, 2, 1]); truncated/renormalised to the editions available. */
  weights: number[];
  /** Category demand is never below the newest edition's value (default true). */
  floorAtLatest: boolean;
  /** Sold-out observations are lower bounds; they are raised by this percentage (default 25). */
  soldOutBumpPercent: number;
  /**
   * Extra demand factor applied after headcount scaling, e.g. 1.1 for "about 10 % more people" when no
   * absolute headcounts exist. Default 1.
   */
  demandFactor: number;
  /** Per-category override of `CategoryInfo.bufferPercent`. */
  bufferPercentByCategory: Record<Id, number>;
}

export const DEFAULT_FORECAST_PARAMS: ForecastParams = {
  historyCount: 3,
  weights: [3, 2, 1],
  floorAtLatest: true,
  soldOutBumpPercent: 25,
  demandFactor: 1,
  bufferPercentByCategory: {},
};

/** One variety the target edition will order, with the article chosen for it (one article per variety). */
export interface TargetSelection {
  varietyId: Id;
  articleId: Id;
  /**
   * Share of its category in percent, for a variety without history in the basis. When given it wins over the
   * reference event's share. Required when neither this event nor the reference event has history for the
   * variety and no `manualPackages` is given.
   */
  initialSharePercent?: number;
  /** Fixed quantity; the engine does not forecast this line (still listed, trace kind `manual`). */
  manualPackages?: number;
}

export interface ForecastRequest {
  categories: CategoryInfo[];
  varieties: VarietyInfo[];
  articles: ArticleInfo[];
  /** Settled editions of the same event (any order; the engine sorts newest first). */
  history: HistoryEdition[];
  /** Settled editions of the reference event: fallback for a new event and for shares of added varieties. */
  referenceHistory: HistoryEdition[];
  target: {
    headcount: number | null;
    /** The complete assortment to order. Varieties with history but not listed here count as removed. */
    selection: TargetSelection[];
  };
  params?: Partial<ForecastParams>;
}

/** Something the engine refuses to guess. The caller (UI or Claude) must ask the user and call again. */
export type MissingInput =
  /** Added variety without history anywhere: give `initialSharePercent` or `manualPackages`. */
  | { kind: 'initialShareRequired'; varietyId: Id; categoryId: Id }
  /** Whole category has no history in the basis (e.g. juice is new): give `manualPackages` per variety. */
  | { kind: 'categoryDemandUnknown'; categoryId: Id; varietyIds: Id[] }
  /** No settled edition at all for this event or its reference event. */
  | { kind: 'noHistory' };

export type ScalingStep =
  | { kind: 'headcount'; fromHeadcount: number; toHeadcount: number; factor: number }
  /** New event without own history: reference event scaled by the headcount ratio. */
  | { kind: 'referenceHeadcount'; fromHeadcount: number; toHeadcount: number; factor: number }
  | { kind: 'demandFactor'; factor: number };

export interface CategoryTrace {
  categoryId: Id;
  /** Which history the base came from. */
  source: 'event' | 'reference';
  /** Years used, newest first, with the weight each got. */
  years: { year: number; weight: number; ml: number; soldOut: boolean }[];
  weightedMeanMl: number;
  /** True if the newest value was higher than the weighted mean and was used instead. */
  flooredAtLatest: boolean;
  /** Per-head values were used (all used editions had a headcount and the target has one). */
  perHead: boolean;
  baseMl: number;
  scaling: ScalingStep[];
  scaledMl: number;
  bufferPercent: number;
  targetMl: number;
}

export type ShareSource =
  /** weighted share from this event's history */
  | 'history'
  /** from the reference event's history (added variety) */
  | 'reference'
  /** given in the request (`initialSharePercent`) */
  | 'initial'
  /** includes the share of dropped varieties, via substitute or proportionally */
  | 'redistributed';

export interface LineTrace {
  sharePercent: number;
  shareSource: ShareSource;
  /** Dropped varieties whose share (partly) moved here, with the share points received. */
  receivedFrom: { varietyId: Id; sharePercentPoints: number; viaSubstitute: boolean }[];
  /** Shares of other varieties were scaled down to make room for added varieties. */
  scaledForAdded: boolean;
  targetMl: number;
  /** volumeMl × unitsPerPackage */
  packageMl: number;
  /** targetMl / packageMl before rounding */
  exactPackages: number;
  /** The minimum of 1 package per selected article raised the result. */
  minimumApplied: boolean;
}

export interface ForecastLine {
  articleId: Id;
  varietyId: Id;
  categoryId: Id;
  suggestedPackages: number;
  /** suggestedPackages × unitsPerPackage */
  suggestedUnits: number;
  /** null for `manualPackages` lines */
  trace: LineTrace | null;
}

export interface ForecastResult {
  status: 'ok' | 'needsInput';
  /** Empty when status is needsInput. */
  lines: ForecastLine[];
  categories: CategoryTrace[];
  missing: MissingInput[];
  /** Dropped varieties (had history, not selected) and where their share went. */
  removed: { varietyId: Id; sharePercent: number; toVarietyIds: Id[] }[];
  params: ForecastParams;
}

// ---------------------------------------------------------------------------------------------------------------
// Consumption history (UI tables, MCP get_event_history)
// ---------------------------------------------------------------------------------------------------------------

export interface HistoryCell {
  orderedUnits: number;
  orderedMl: number;
  /** null while the edition is not settled */
  consumedUnits: number | null;
  consumedMl: number | null;
  soldOut: boolean;
}

export interface EventHistory {
  eventId: Id;
  /** Columns, newest first */
  editions: { editionId: Id; year: number; status: EditionStatus; headcount: number | null; orderAssumed: boolean }[];
  categories: {
    categoryId: Id;
    /** One cell per edition column (same order) */
    totals: HistoryCell[];
    varieties: { varietyId: Id; cells: HistoryCell[] }[];
  }[];
}

// ---------------------------------------------------------------------------------------------------------------
// Invoice pipeline
// ---------------------------------------------------------------------------------------------------------------

/** One invoice line as Claude (or the UI) read it from the document. Decimal numbers, as printed. */
export interface InvoiceLineInput {
  supplierArticleNo?: string | null;
  description: string;
  /** Packages if the hint names a package ("20 x 0,50 l"), else bottles. */
  quantity: number;
  /** e.g. "20 x 0,50 l", "0,50 l", "Pet 12 x 1,00 l". When missing, parsed from the description. */
  packageHint?: string | null;
  unitPrice: number;
  lineTotal: number;
}

export interface InvoiceInput {
  supplierId: Id;
  invoiceNo?: string | null;
  /** ISO date */
  invoiceDate?: string | null;
  lines: InvoiceLineInput[];
  /** Grand total as printed (including deposit lines if the document includes them). */
  total: number;
}

export interface ParsedPackage {
  /** package = "N x V l"; single = only "V l"; unknown = no volume found */
  kind: 'package' | 'single' | 'unknown';
  unitsPerPackage: number | null;
  volumeMl: number | null;
  container: 'pet' | 'glass' | 'can' | null;
}

export type InvoiceDiscrepancy =
  | { kind: 'lineTotal'; lineIndex: number; expectedCents: number; actualCents: number }
  | { kind: 'invoiceTotal'; expectedCents: number; actualCents: number }
  | { kind: 'nonPositiveQuantity'; lineIndex: number }
  | { kind: 'fractionalQuantity'; lineIndex: number }
  /** hint says 24 per package but the matched article has 20 */
  | { kind: 'packageMismatch'; lineIndex: number; articleId: Id; hintUnits: number; articleUnits: number }
  | { kind: 'volumeMismatch'; lineIndex: number; articleId: Id; hintMl: number; articleMl: number };

export interface InvoiceValidation {
  ok: boolean;
  discrepancies: InvoiceDiscrepancy[];
  /** Indexes of deposit (Pfand/Leergut) lines: validated for totals, excluded from consumption. */
  depositLineIndexes: number[];
  linesTotalCents: number;
  invoiceTotalCents: number;
}

export interface MatchCandidate {
  articleId: Id;
  /** 0..1 */
  score: number;
}

export type LineMatch =
  /** `confirmed` = mapped by a person (never produced by `matchInvoiceLines`) */
  | { lineIndex: number; status: 'matched'; articleId: Id; via: 'alias' | 'articleNo' | 'fuzzy' | 'confirmed'; score: number }
  | { lineIndex: number; status: 'unmatched'; candidates: MatchCandidate[]; candidateVarietyIds: Id[] }
  | { lineIndex: number; status: 'deposit' };

/** Learned mapping, looked up first. At least one of articleNo / normalizedName is set. */
export interface AliasInfo {
  supplierId: Id;
  supplierArticleNo: string | null;
  normalizedName: string | null;
  articleId: Id;
}

/** Consumed bottles per article, summed over package and single lines. */
export interface ArticleConsumption {
  articleId: Id;
  units: number;
  /** Contributing line indexes */
  lineIndexes: number[];
}
