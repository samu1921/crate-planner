/**
 * Contract (Phase 0/1): format of `data/seed.local.json` (real data, gitignored) and `data/seed.example.json`
 * (anonymised, committed). Imported with `npm run seed:local [-- path]` or, in Docker,
 * `docker compose exec -T app node dist/seed.js - < data/seed.local.json`.
 *
 * Rules for the importer:
 * - Target club: the only club in the database (created on startup from CLUB_NAME), updated with `club`; if none
 *   exists it is created; more than one club → `--club <id>` is required.
 * - Idempotent: every entity is upserted by its natural key within the club (supplier/category/variety/event by name,
 *   article by supplier + supplierArticleNo, else supplier + name; edition by event + year; order line by
 *   edition + article). Running the import twice changes nothing.
 * - References between entities use names (and article numbers for articles), never ids.
 * - Money in the file is in euros as written on the invoice (converted with `toCents`), volumes in millilitres.
 * - `invoice` blocks are validated in Phase 1 but only imported from Phase 3 on, through the real invoice service
 *   (record → confirm `mappings` → apply), so the import exercises the pipeline.
 */
import { z } from 'zod';
import { EDITION_STATUSES, LOCALES } from '@crate-planner/domain';

const name = z.string().trim().min(1).max(200);
const optionalText = z.string().trim().max(2000).optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
/** Local date-time in the club's timezone, e.g. `2026-12-11T16:00`. */
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'YYYY-MM-DDTHH:mm');
const handover = z.enum(['delivery', 'pickup']);

/** Article reference: supplier article number (exact) or article name (exact), within the edition's supplier. */
const articleRef = z.string().trim().min(1);

export const seedInvoiceLine = z.object({
  supplierArticleNo: z.string().trim().min(1).optional(),
  description: name,
  quantity: z.number(),
  packageHint: z.string().trim().min(1).optional(),
  unitPrice: z.number(),
  lineTotal: z.number(),
});

export const seedInvoice = z.object({
  invoiceNo: z.string().trim().min(1).optional(),
  invoiceDate: isoDate.optional(),
  total: z.number(),
  lines: z.array(seedInvoiceLine).min(1),
  /** Confirmations for lines that do not match automatically: 0-based line index → article. */
  mappings: z.array(z.object({ line: z.number().int().min(0), article: articleRef })).default([]),
});

export const seedOrderLine = z.object({
  article: articleRef,
  packages: z.number().int().min(0),
  origin: z.enum(['manual', 'assumed']).default('manual'),
  note: optionalText,
});

export const seedFile = z.object({
  version: z.literal(1),
  club: z.object({
    name,
    shortName: name,
    legalName: optionalText,
    ordererName: optionalText,
    ordererPhone: optionalText,
    ordererEmail: optionalText,
    orderNumberPrefix: z.string().trim().min(1).max(10).optional(),
    standardNote: optionalText,
    timezone: z.string().optional(),
    defaultLocale: z.enum(LOCALES).optional(),
  }),
  suppliers: z.array(
    z.object({ name, contactPerson: optionalText, phone: optionalText, email: optionalText, address: optionalText }),
  ),
  categories: z.array(
    z.object({ name, bufferPercent: z.number().int().min(0).max(500).default(25), sortOrder: z.number().int().default(0) }),
  ),
  varieties: z.array(
    z.object({
      name,
      category: name,
      substitute: name.optional(),
      substituteFactor: z.number().positive().max(10).default(1),
      active: z.boolean().default(true),
      sortOrder: z.number().int().default(0),
    }),
  ),
  articles: z.array(
    z.object({
      supplier: name,
      supplierArticleNo: z.string().trim().min(1).optional(),
      name,
      variety: name,
      volumeMl: z.number().int().positive(),
      unitsPerPackage: z.number().int().positive(),
      packageLabel: optionalText,
      active: z.boolean().default(true),
    }),
  ),
  events: z.array(
    z.object({
      name,
      defaultLocation: optionalText,
      defaultInvoiceRecipient: optionalText,
      defaultContactName: optionalText,
      defaultContactPhone: optionalText,
      defaultHandover: handover.default('delivery'),
      defaultSupplier: name.optional(),
      referenceEvent: name.optional(),
    }),
  ),
  editions: z.array(
    z.object({
      event: name,
      year: z.number().int().min(2000).max(2100),
      supplier: name,
      eventDate: isoDate.optional(),
      handover: handover.optional(),
      handoverAt: localDateTime.optional(),
      returnAt: localDateTime.optional(),
      location: optionalText,
      invoiceRecipient: optionalText,
      contactName: optionalText,
      contactPhone: optionalText,
      headcount: z.number().int().positive().optional(),
      notes: optionalText,
      status: z.enum(EDITION_STATUSES),
      orderNumber: z.string().trim().min(1).optional(),
      orderDate: isoDate.optional(),
      orderAssumed: z.boolean().default(false),
      lines: z.array(seedOrderLine).default([]),
      invoice: seedInvoice.optional(),
    }),
  ),
});

export type SeedFile = z.infer<typeof seedFile>;
