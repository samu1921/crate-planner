/**
 * Response and request shapes of the REST API, written against the actual server code
 * (apps/server/src/services/*, routes/*). REST views are the MCP views of apps/server/src/mcp/contract.ts plus ids.
 * Dates: `YYYY-MM-DD` strings for calendar days, `YYYY-MM-DDTHH:mm` for club-local date-times, ISO instants for
 * timestamps (createdAt …). Money from the invoice endpoints is decimal euros, everything else integer cents.
 */
import type { EditionStatus, EventHistory, Handover, Id, Locale, OrderLineOrigin, Role } from '@crate-planner/domain';

export type { EditionStatus, Handover, Id, Locale, OrderLineOrigin, Role };

// --- Session, users, club ---------------------------------------------------------------------------------------

export interface SessionUser {
  id: Id;
  username: string;
  role: Role;
  locale: Locale;
  club: { id: Id; shortName: string };
}

export interface UserAccount {
  id: Id;
  username: string;
  role: Role;
  locale: Locale;
  createdAt: string;
}
export interface UserCreate {
  username: string;
  password: string;
  role: Role;
  locale?: Locale;
}
export interface UserUpdate {
  role?: Role;
  password?: string;
  locale?: Locale;
}

export interface Club {
  id: Id;
  name: string;
  shortName: string;
  legalName: string | null;
  logoAssetId: Id | null;
  ordererName: string | null;
  ordererPhone: string | null;
  ordererEmail: string | null;
  orderNumberPrefix: string;
  standardNote: string | null;
  timezone: string;
  defaultLocale: Locale;
}
/** Empty strings and null clear the optional text fields */
export type ClubUpdate = Partial<Omit<Club, 'id' | 'logoAssetId'>>;

// --- Assortment -------------------------------------------------------------------------------------------------

export interface Supplier {
  id: Id;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
}
export type SupplierInput = Omit<Supplier, 'id'>;

export interface Category {
  id: Id;
  name: string;
  bufferPercent: number;
  sortOrder: number;
}
export interface CategoryInput {
  name: string;
  bufferPercent?: number;
  sortOrder?: number;
}

export interface Variety {
  id: Id;
  name: string;
  /** Category name */
  category: string;
  categoryId: Id;
  /** Substitute variety name */
  substitute: string | null;
  substituteVarietyId: Id | null;
  substituteFactor: number;
  active: boolean;
  sortOrder: number;
}
export interface VarietyInput {
  name: string;
  categoryId: Id;
  substituteVarietyId?: Id | null;
  substituteFactor?: number;
  active?: boolean;
  sortOrder?: number;
}

export interface Article {
  id: Id;
  name: string;
  /** Supplier name */
  supplier: string;
  supplierId: Id;
  /** Variety name */
  variety: string;
  varietyId: Id;
  supplierArticleNo: string | null;
  volumeMl: number;
  unitsPerPackage: number;
  /** Own label, else "20 × 0,5 l" in the locale of the request (use `useFormat().packageLabel` for live locale) */
  packageLabel: string;
  /** The stored label as typed, null when the label is generated from the numbers */
  customPackageLabel: string | null;
  active: boolean;
}
export interface ArticleInput {
  name: string;
  supplierId: Id;
  varietyId: Id;
  supplierArticleNo?: string | null;
  volumeMl: number;
  unitsPerPackage: number;
  packageLabel?: string | null;
  active?: boolean;
}
export interface ArticleFilter {
  supplierId?: Id;
  varietyId?: Id;
  includeInactive?: boolean;
}

/** `GET /api/assortment`: the tree the order screens work with */
export interface AssortmentArticle {
  id: Id;
  name: string;
  supplier: string;
  supplierId: Id;
  supplierArticleNo: string | null;
  volumeMl: number;
  unitsPerPackage: number;
  packageLabel: string;
  customPackageLabel: string | null;
  active: boolean;
}
export interface AssortmentVariety {
  id: Id;
  name: string;
  active: boolean;
  sortOrder: number;
  substitute: { variety: string; factor: number } | null;
  articles: AssortmentArticle[];
}
export interface AssortmentCategory extends Category {
  varieties: AssortmentVariety[];
}
export interface Assortment {
  suppliers: Supplier[];
  categories: AssortmentCategory[];
}

// --- Events -----------------------------------------------------------------------------------------------------

export interface EventRecord {
  id: Id;
  name: string;
  /** Reference event name */
  referenceEvent: string | null;
  referenceEventId: Id | null;
  /** Supplier name */
  defaultSupplier: string | null;
  defaultSupplierId: Id | null;
  defaultLocation: string | null;
  defaultInvoiceRecipient: string | null;
  defaultContactName: string | null;
  defaultContactPhone: string | null;
  defaultHandover: Handover;
  active: boolean;
}
export interface EventWithEditions extends EventRecord {
  /** Newest year first */
  editions: EditionSummary[];
}
export interface EventInput {
  name: string;
  defaultLocation?: string | null;
  defaultInvoiceRecipient?: string | null;
  defaultContactName?: string | null;
  defaultContactPhone?: string | null;
  defaultHandover?: Handover;
  defaultSupplierId?: Id | null;
  referenceEventId?: Id | null;
  active?: boolean;
}
/** `GET /api/events/:id/history`: the domain history plus the names the tables show */
export interface EventHistoryView {
  event: { id: Id; name: string };
  editions: EventHistory['editions'];
  categories: {
    categoryId: Id;
    category: string;
    totals: { year: number; orderedLiters: number; consumedLiters: number | null }[];
    varieties: {
      varietyId: Id;
      variety: string;
      cells: { year: number; orderedUnits: number; consumedUnits: number | null; orderedLiters: number; consumedLiters: number | null; soldOut: boolean }[];
    }[];
  }[];
}

// --- Editions ---------------------------------------------------------------------------------------------------

export interface EditionSummary {
  editionId: Id;
  /** Event name */
  event: string;
  year: number;
  eventDate: string | null;
  status: EditionStatus;
  orderNumber: string | null;
  /** Optimistic lock: send it back as `expectedVersion` */
  version: number;
}
export type InvoiceStatus = 'pending_review' | 'applied';
/** `GET /api/editions` */
export interface EditionListItem extends EditionSummary {
  eventId: Id;
  supplierId: Id;
  headcount: number | null;
  handover: Handover;
  /** Club-local `YYYY-MM-DDTHH:mm` */
  handoverAt: string | null;
  location: string | null;
  orderDate: string | null;
  lineCount: number;
  invoiceStatus: InvoiceStatus | null;
}
export interface EditionFilter {
  status?: EditionStatus;
  eventId?: Id;
  upcoming?: boolean;
}

export interface OrderLine {
  orderLineId: Id;
  article: { id: Id; name: string };
  supplierArticleNo: string | null;
  variety: { id: Id; name: string };
  category: { id: Id; name: string };
  packageLabel: string;
  unitsPerPackage: number;
  volumeMl: number;
  /** null for lines that were never forecast (manual, invoice) */
  suggestedPackages: number | null;
  orderedPackages: number;
  /** Bottles, null until settled */
  consumedUnits: number | null;
  soldOut: boolean;
  manualOverride: boolean;
  /** Free remark on the line (internal, not printed on the order PDF) */
  note: string | null;
  origin: OrderLineOrigin;
  /** Forecast explanation in the user's locale */
  explanation: string | null;
}

export interface Edition extends EditionSummary {
  eventId: Id;
  handover: Handover;
  /** Club-local `YYYY-MM-DDTHH:mm` */
  handoverAt: string | null;
  returnAt: string | null;
  location: string | null;
  invoiceRecipient: string | null;
  contactName: string | null;
  contactPhone: string | null;
  ordererName: string | null;
  ordererPhone: string | null;
  ordererEmail: string | null;
  headcount: number | null;
  notes: string | null;
  orderDate: string | null;
  orderAssumed: boolean;
  supplier: { id: Id; name: string };
  lines: OrderLine[];
  invoice: { invoiceId: Id; status: InvoiceStatus; canApply: boolean } | null;
}
/** `GET /api/editions/:id` */
export interface EditionDetail extends Edition {
  latestForecast: LatestForecast | null;
}

/** The editable key facts, shared by create and update. `null` clears a field. */
export interface EditionFacts {
  eventDate?: string | null;
  handover?: Handover;
  handoverAt?: string | null;
  returnAt?: string | null;
  location?: string | null;
  invoiceRecipient?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  ordererName?: string | null;
  ordererPhone?: string | null;
  ordererEmail?: string | null;
  headcount?: number | null;
  notes?: string | null;
  supplierId?: Id;
}
export interface EditionCreate extends EditionFacts {
  eventId: Id;
  year: number;
}
export interface EditionUpdate extends EditionFacts {
  expectedVersion?: number;
  /** `settled` is only reached by applying an invoice */
  status?: Exclude<EditionStatus, 'settled'>;
  orderNumber?: string | null;
  orderDate?: string | null;
}

export interface OrderLinesInput {
  mode: 'merge' | 'replace';
  /** `packages: 0` removes the line in merge mode */
  lines: { articleId: Id; packages: number; note?: string | null }[];
}
export interface OrderLinePatch {
  orderedPackages?: number;
  consumedUnits?: number | null;
  soldOut?: boolean;
  note?: string | null;
}

// --- Forecast ---------------------------------------------------------------------------------------------------

export interface ForecastMissing {
  kind: 'initialShareRequired' | 'categoryDemandUnknown' | 'noHistory';
  category: string | null;
  varieties: string[];
  /** What to ask the user, in the locale of the request */
  question: string;
}
export interface ForecastLineView {
  article: { id: Id; name: string };
  variety: string;
  category: string;
  packageLabel: string;
  unitsPerPackage: number;
  suggestedPackages: number;
  currentPackages: number | null;
  explanation: string;
}
export interface Forecast {
  forecastId: Id;
  edition: EditionSummary;
  /** `needsInput`: answer `missing` and call again; it cannot be applied */
  status: 'ok' | 'needsInput';
  basis: { source: 'event' | 'reference'; event: string; years: number[] };
  categories: { category: string; targetLiters: number; explanation: string }[];
  lines: ForecastLineView[];
  removed: { variety: string; sharePercent: number; movedTo: string[] }[];
  missing: ForecastMissing[];
}
export interface LatestForecast extends Forecast {
  createdAt: string;
  appliedAt: string | null;
  /** The edition changed after the forecast was made */
  stale: boolean;
}
/** Refs (`variety`, `article`, `basedOnEvent`) accept the uuid or the exact name. */
export interface ForecastRequestBody {
  headcount?: number | null;
  demandFactor?: number;
  remove?: string[];
  add?: { variety: string; article?: string; initialSharePercent?: number; manualPackages?: number }[];
  swap?: { variety: string; article: string }[];
  /** Per category (name or id) buffer override in percent */
  bufferPercent?: Record<string, number>;
  historyCount?: number;
  basedOnEvent?: string;
}
export interface ForecastApply {
  overwriteManual?: boolean;
  keepOthers?: boolean;
  adjustments?: { articleId: Id; packages: number }[];
}

// --- Invoices ---------------------------------------------------------------------------------------------------

export interface InvoiceLineInput {
  supplierArticleNo?: string | null;
  description: string;
  /** Packages if the hint names a package ("20 x 0,50 l"), else bottles */
  quantity: number;
  packageHint?: string | null;
  /** Decimal euros as printed */
  unitPrice: number;
  lineTotal: number;
}
export interface InvoiceInput {
  supplierId?: Id;
  invoiceNo?: string | null;
  invoiceDate?: string | null;
  lines: InvoiceLineInput[];
  total: number;
  /** Apply at once when everything matches and validates */
  apply?: boolean;
}
export interface InvoiceLineMatch {
  lineIndex: number;
  description: string;
  status: 'matched' | 'unmatched' | 'deposit';
  via: 'alias' | 'articleNo' | 'fuzzy' | 'confirmed' | null;
  article: { id: Id; name: string } | null;
  /** Bottles this line contributes */
  units: number | null;
  candidates: { articleId: Id; name: string; packageLabel: string; score: number }[];
  candidateVarieties: { id: Id; name: string }[];
}
export interface Invoice {
  invoiceId: Id;
  edition: EditionSummary;
  status: InvoiceStatus;
  invoiceNo: string | null;
  invoiceDate: string | null;
  /** Applied although discrepancies existed */
  forced: boolean;
  appliedAt: string | null;
  validation: {
    ok: boolean;
    /** `message` is rendered by the server in the user's locale */
    discrepancies: { kind: string; lineIndex: number | null; message: string }[];
    /** Decimal euros */
    linesTotal: number;
    invoiceTotal: number;
  };
  lines: InvoiceLineMatch[];
  unmatchedCount: number;
  canApply: boolean;
  consumptionPreview: { article: string; units: number; orderedUnits: number; soldOut: boolean }[];
}
/** `POST /api/invoices/:id/apply`: the invoice view, with `edition` replaced by the settled edition in full */
export type InvoiceApplied = Omit<Invoice, 'edition'> & { edition: Edition };
export interface InvoiceMappingInput {
  mappings: {
    lineIndex: number;
    articleId?: Id;
    newArticle?: {
      /** Variety uuid or name */
      variety: string;
      name: string;
      supplierArticleNo?: string | null;
      volumeMl: number;
      unitsPerPackage: number;
      packageLabel?: string | null;
    };
  }[];
  rememberAlias?: boolean;
}

// --- Audit, OAuth -----------------------------------------------------------------------------------------------

export interface AuditEntry {
  id: number;
  createdAt: string;
  userId: Id | null;
  username: string | null;
  channel: 'web' | 'mcp';
  clientId: string | null;
  /** `<entity>.<verb>`, e.g. `user.create` */
  action: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
}
export interface AuditPage {
  entries: AuditEntry[];
  /** Pass as `before` for the next (older) page; null at the end */
  next: number | null;
}

export type OAuthScope = 'club:read' | 'club:write';
export interface ConsentRequest {
  client: { name: string; uri: string | null; redirectHost: string };
  scopes: OAuthScope[];
  grantable: OAuthScope[];
  previouslyGranted: boolean;
  user: { username: string; role: Role; club: string };
}
export interface OAuthGrant {
  id: Id;
  client: { name: string; uri: string | null };
  scopes: OAuthScope[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface Health {
  status: string;
  db: string;
  pdf: string;
}
