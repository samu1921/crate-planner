/**
 * Database schema of crate-planner (Phase 0 contract). drizzle-kit generates the migrations from this file.
 *
 * - Multi-tenant from day one: every club-owned table has `club_id`; every query filters by the caller's club.
 * - Volumes in millilitres, money in cents (integers). Timestamps with time zone; calendar dates as `date`.
 * - Rows are referenced by uuid. Deletes of master data are blocked while referenced (`restrict`), except where
 *   a child has no meaning without its parent (`cascade`).
 */
import type {
  EditionStatus,
  ForecastParams,
  ForecastResult,
  Handover,
  InvoiceLineInput,
  InvoiceValidation,
  LineMatch,
  Locale,
  OrderLineOrigin,
  Role,
  TargetSelection,
} from '@crate-planner/domain';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** Binary data (logo, rendered PDFs); node-postgres returns a Buffer */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const clubId = () =>
  uuid('club_id')
    .notNull()
    .references(() => clubs.id, { onDelete: 'cascade' });

// =================================================================================================================
// Tenant and access
// =================================================================================================================

export const clubs = pgTable('clubs', {
  id: id(),
  /** "Musikverein Beispielstadt e.V." – PDF header */
  name: text('name').notNull(),
  /** "MV Beispielstadt" – UI header, file names */
  shortName: text('short_name').notNull(),
  /** Legal name for the PDF footer; falls back to `name` */
  legalName: text('legal_name'),
  logoAssetId: uuid('logo_asset_id').references((): AnyPgColumn => assets.id, { onDelete: 'set null' }),
  /** Default orderer printed on the PDF; each edition copies these on creation and may change them */
  ordererName: text('orderer_name'),
  ordererPhone: text('orderer_phone'),
  ordererEmail: text('orderer_email'),
  /** Order numbers are `${prefix}-${YYYYMMDD}` of the order date, e.g. AB-20261101 */
  orderNumberPrefix: text('order_number_prefix').notNull().default('AB'),
  /** Standard note on every PDF. null → the translated default "Unopened crates will be returned." */
  standardNote: text('standard_note'),
  /** IANA zone for rendering delivery times (PDF, MCP summaries) */
  timezone: text('timezone').notNull().default('Europe/Berlin'),
  defaultLocale: text('default_locale').$type<Locale>().notNull().default('de'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable(
  'users',
  {
    id: id(),
    clubId: clubId(),
    /** Globally unique, so login needs no club selection */
    username: text('username').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    /** admin: everything incl. users; editor: all data, no users; viewer: read-only (also via MCP) */
    role: text('role').$type<Role>().notNull().default('viewer'),
    locale: text('locale').$type<Locale>().notNull().default('de'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('users_club_idx').on(t.clubId)],
);

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the cookie token */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** Uploaded images (club logo) */
export const assets = pgTable('assets', {
  id: id(),
  clubId: clubId(),
  contentType: text('content_type').notNull(),
  data: bytea('data').notNull(),
  createdAt: createdAt(),
});

// =================================================================================================================
// Assortment
// =================================================================================================================

export const suppliers = pgTable(
  'suppliers',
  {
    id: id(),
    clubId: clubId(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    phone: text('phone'),
    email: text('email'),
    /** Multi-line postal address */
    address: text('address'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('suppliers_club_name_uq').on(t.clubId, t.name)],
);

/** Demand pool in litres: beer, cola-like, lemonade/spritzer, water sparkling, water still, wine, juice … */
export const categories = pgTable(
  'categories',
  {
    id: id(),
    clubId: clubId(),
    name: text('name').notNull(),
    bufferPercent: integer('buffer_percent').notNull().default(25),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('categories_club_name_uq').on(t.clubId, t.name),
    check('categories_buffer_ck', sql`${t.bufferPercent} between 0 and 500`),
  ],
);

/** What people drink, independent of brand and bottle size: "Export", "Pils", "Cola Zero", "Wein rot" */
export const varieties = pgTable(
  'varieties',
  {
    id: id(),
    clubId: clubId(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    substituteVarietyId: uuid('substitute_variety_id').references((): AnyPgColumn => varieties.id, { onDelete: 'set null' }),
    substituteFactor: real('substitute_factor').notNull().default(1),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('varieties_club_name_uq').on(t.clubId, t.name),
    index('varieties_category_idx').on(t.categoryId),
    check('varieties_factor_ck', sql`${t.substituteFactor} >= 0 and ${t.substituteFactor} <= 5`),
    check('varieties_no_self_substitute_ck', sql`${t.substituteVarietyId} is distinct from ${t.id}`),
  ],
);

/** A supplier's product as ordered and invoiced: "Kaiser Export, 20 × 0.5 l, Art. 536" */
export const articles = pgTable(
  'articles',
  {
    id: id(),
    clubId: clubId(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    varietyId: uuid('variety_id')
      .notNull()
      .references(() => varieties.id, { onDelete: 'restrict' }),
    supplierArticleNo: text('supplier_article_no'),
    name: text('name').notNull(),
    volumeMl: integer('volume_ml').notNull(),
    unitsPerPackage: integer('units_per_package').notNull(),
    /** Optional own label; generated as "20 × 0.5 l" when null */
    packageLabel: text('package_label'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // One article per supplier article number (the same number covers crates and single bottles on invoices).
    uniqueIndex('articles_supplier_no_uq').on(t.supplierId, t.supplierArticleNo).where(sql`${t.supplierArticleNo} is not null`),
    index('articles_variety_idx').on(t.varietyId),
    check('articles_volume_ck', sql`${t.volumeMl} between 1 and 100000`),
    check('articles_units_ck', sql`${t.unitsPerPackage} between 1 and 1000`),
  ],
);

/** Learned invoice mapping (supplier + article no. and/or normalised name → article) */
export const articleAliases = pgTable(
  'article_aliases',
  {
    id: id(),
    clubId: clubId(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    supplierArticleNo: text('supplier_article_no'),
    normalizedName: text('normalized_name'),
    articleId: uuid('article_id')
      .notNull()
      .references(() => articles.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('aliases_no_uq').on(t.supplierId, t.supplierArticleNo).where(sql`${t.supplierArticleNo} is not null`),
    uniqueIndex('aliases_name_uq').on(t.supplierId, t.normalizedName).where(sql`${t.supplierArticleNo} is null`),
    check('aliases_key_ck', sql`${t.supplierArticleNo} is not null or ${t.normalizedName} is not null`),
  ],
);

// =================================================================================================================
// Events, editions, orders
// =================================================================================================================

/** Recurring event: Herbstkonzert, Weihnachtsfeier … Defaults are copied into each new edition. */
export const events = pgTable(
  'events',
  {
    id: id(),
    clubId: clubId(),
    name: text('name').notNull(),
    defaultLocation: text('default_location'),
    defaultInvoiceRecipient: text('default_invoice_recipient'),
    defaultContactName: text('default_contact_name'),
    defaultContactPhone: text('default_contact_phone'),
    defaultHandover: text('default_handover').$type<Handover>().notNull().default('delivery'),
    defaultSupplierId: uuid('default_supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    /** History source for a new event, and for the shares of varieties this event never had */
    referenceEventId: uuid('reference_event_id').references((): AnyPgColumn => events.id, { onDelete: 'set null' }),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('events_club_name_uq').on(t.clubId, t.name),
    check('events_no_self_reference_ck', sql`${t.referenceEventId} is distinct from ${t.id}`),
  ],
);

/** One occurrence of an event ("Weihnachtsfeier 2026") with its key facts and order */
export const editions = pgTable(
  'editions',
  {
    id: id(),
    clubId: clubId(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    year: integer('year').notNull(),
    eventDate: date('event_date'),
    handover: text('handover').$type<Handover>().notNull().default('delivery'),
    /** Delivery to the location, or pickup at the store */
    handoverAt: timestamp('handover_at', { withTimezone: true }),
    /** Collection of empties and unopened crates (or return to the store) */
    returnAt: timestamp('return_at', { withTimezone: true }),
    location: text('location'),
    invoiceRecipient: text('invoice_recipient'),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    ordererName: text('orderer_name'),
    ordererPhone: text('orderer_phone'),
    ordererEmail: text('orderer_email'),
    headcount: integer('headcount'),
    notes: text('notes'),
    status: text('status').$type<EditionStatus>().notNull().default('draft'),
    orderNumber: text('order_number'),
    orderDate: date('order_date'),
    /** The order was reconstructed, not known (history quality flag, shown in UI and MCP history) */
    orderAssumed: boolean('order_assumed').notNull().default(false),
    /** Optimistic concurrency for edits from web and MCP at the same time */
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('editions_event_year_uq').on(t.eventId, t.year),
    uniqueIndex('editions_club_order_no_uq').on(t.clubId, t.orderNumber).where(sql`${t.orderNumber} is not null`),
    index('editions_club_date_idx').on(t.clubId, t.eventDate),
    check('editions_headcount_ck', sql`${t.headcount} is null or ${t.headcount} > 0`),
    check('editions_year_ck', sql`${t.year} between 2000 and 2100`),
  ],
);

/** Edition × article. Packages ordered, bottles consumed (from the invoice). */
export const orderLines = pgTable(
  'order_lines',
  {
    id: id(),
    editionId: uuid('edition_id')
      .notNull()
      .references(() => editions.id, { onDelete: 'cascade' }),
    articleId: uuid('article_id')
      .notNull()
      .references(() => articles.id, { onDelete: 'restrict' }),
    /** Last forecast value applied to this line (null: never forecast) */
    suggestedPackages: integer('suggested_packages'),
    orderedPackages: integer('ordered_packages').notNull().default(0),
    /** Bottles billed; null until the invoice is applied */
    consumedUnits: integer('consumed_units'),
    /** consumed = ordered × units per package; set automatically unless `soldOutManual` */
    soldOut: boolean('sold_out').notNull().default(false),
    soldOutManual: boolean('sold_out_manual').notNull().default(false),
    /** Kept when a suggestion is applied again (unless explicitly overwritten) */
    manualOverride: boolean('manual_override').notNull().default(false),
    origin: text('origin').$type<OrderLineOrigin>().notNull().default('manual'),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('order_lines_edition_article_uq').on(t.editionId, t.articleId),
    check('order_lines_ordered_ck', sql`${t.orderedPackages} >= 0`),
    check('order_lines_consumed_ck', sql`${t.consumedUnits} is null or ${t.consumedUnits} >= 0`),
  ],
);

export type InvoiceStatus = 'pending_review' | 'applied';

/** The store's invoice for an edition, as received (one per edition; recording again replaces it) */
export const invoices = pgTable('invoices', {
  id: id(),
  clubId: clubId(),
  editionId: uuid('edition_id')
    .notNull()
    .unique()
    .references(() => editions.id, { onDelete: 'cascade' }),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id, { onDelete: 'restrict' }),
  invoiceNo: text('invoice_no'),
  invoiceDate: date('invoice_date'),
  /** Lines exactly as received */
  lines: jsonb('lines').$type<InvoiceLineInput[]>().notNull(),
  totalCents: integer('total_cents').notNull(),
  validation: jsonb('validation').$type<InvoiceValidation>().notNull(),
  /** Matching result, updated by confirm_invoice_mapping */
  matches: jsonb('matches').$type<LineMatch[]>().notNull(),
  status: text('status').$type<InvoiceStatus>().notNull().default('pending_review'),
  /** Applied despite discrepancies */
  forced: boolean('forced').notNull().default(false),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  appliedBy: uuid('applied_by').references(() => users.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Stored forecast runs, so the UI can show suggestion vs. final value and the explanation later */
export const forecasts = pgTable(
  'forecasts',
  {
    id: id(),
    editionId: uuid('edition_id')
      .notNull()
      .references(() => editions.id, { onDelete: 'cascade' }),
    params: jsonb('params').$type<ForecastParams>().notNull(),
    /** Headcount, selection and basis the run used, plus the edition version it was computed for (`forecastStale`) */
    input: jsonb('input')
      .$type<{
        headcount: number | null;
        selection: TargetSelection[];
        historyEditionIds: string[];
        referenceEditionIds: string[];
        editionVersion: number;
        /** Hash of the edition inputs the run depends on (lines, headcount, supplier); absent in older rows → compare `editionVersion` */
        inputFingerprint?: string;
        basis: { source: 'event' | 'reference'; eventId: string; years: number[] };
      }>()
      .notNull(),
    result: jsonb('result').$type<ForecastResult>().notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('forecasts_edition_idx').on(t.editionId, t.createdAt)],
);

/** Rendered PDFs behind short-lived download links (MCP `render_order_pdf`) */
export const renderedDocuments = pgTable(
  'rendered_documents',
  {
    /** SHA-256 of the random token in the link */
    id: text('id').primaryKey(),
    clubId: clubId(),
    editionId: uuid('edition_id')
      .notNull()
      .references(() => editions.id, { onDelete: 'cascade' }),
    locale: text('locale').$type<Locale>().notNull(),
    filename: text('filename').notNull(),
    pdf: bytea('pdf').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('rendered_documents_expiry_idx').on(t.expiresAt)],
);

/** Who changed what, from the web UI or through Claude */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    clubId: clubId(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** 'web' or 'mcp' */
    channel: text('channel').$type<'web' | 'mcp'>().notNull(),
    /** OAuth client for channel mcp */
    clientId: text('client_id'),
    /** e.g. 'edition.update', 'orderLines.set', 'invoice.apply' */
    action: text('action').notNull(),
    entityId: uuid('entity_id'),
    details: jsonb('details'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_club_idx').on(t.clubId, t.createdAt)],
);

// =================================================================================================================
// OAuth 2.1 authorization server for the MCP connector
// =================================================================================================================

/** Registered via DCR (RFC 7591) or discovered via a Client ID Metadata Document (client_id is an https URL) */
export const oauthClients = pgTable('oauth_clients', {
  /** Random id for DCR clients; the metadata URL for CIMD clients */
  clientId: text('client_id').primaryKey(),
  kind: text('kind').$type<'dcr' | 'cimd'>().notNull(),
  /** SHA-256 of the secret for confidential DCR clients; null for public clients */
  secretHash: text('secret_hash'),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method').$type<'none' | 'client_secret_post' | 'client_secret_basic'>().notNull(),
  clientName: text('client_name'),
  clientUri: text('client_uri'),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  /** Full registration / metadata document as received */
  metadata: jsonb('metadata').notNull(),
  /** CIMD: when the document was last fetched (cache) */
  fetchedAt: timestamp('fetched_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** Pending /oauth/authorize requests while the user logs in and consents (10 minutes) */
export const oauthRequests = pgTable('oauth_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  state: text('state'),
  codeChallenge: text('code_challenge').notNull(),
  /** Requested scopes (space separated) */
  scope: text('scope').notNull(),
  /** RFC 8707 resource, must be this server's MCP URL */
  resource: text('resource').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const oauthCodes = pgTable('oauth_codes', {
  /** SHA-256 of the code */
  id: text('id').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  /** Granted scopes: requested ∩ allowed by role */
  scope: text('scope').notNull(),
  resource: text('resource').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** Access and refresh tokens (opaque, only hashes stored). Refresh tokens rotate within a family. */
export const oauthTokens = pgTable(
  'oauth_tokens',
  {
    /** SHA-256 of the token */
    id: text('id').primaryKey(),
    kind: text('kind').$type<'access' | 'refresh'>().notNull(),
    /** All tokens of one authorization share a family; reuse of a rotated refresh token revokes the family */
    familyId: uuid('family_id').notNull(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    resource: text('resource').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Refresh token already exchanged */
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('oauth_tokens_family_idx').on(t.familyId), index('oauth_tokens_user_idx').on(t.userId)],
);

/** Remembered consent per user and client; listed (and revocable) under Account → Connected apps */
export const oauthGrants = pgTable(
  'oauth_grants',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('oauth_grants_user_client_uq').on(t.userId, t.clientId)],
);
