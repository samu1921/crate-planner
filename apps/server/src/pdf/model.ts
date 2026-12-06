import type { Handover } from '@crate-planner/domain';

/** One printed order line (ordered packages > 0), already joined with its article, variety and category. */
export interface PdfLine {
  categoryName: string;
  categorySortOrder: number;
  varietySortOrder: number;
  articleName: string;
  supplierArticleNo: string | null;
  volumeMl: number;
  unitsPerPackage: number;
  /** The article's own label; generated from the numbers when null */
  packageLabel: string | null;
  packages: number;
}

/** Everything the template needs, loaded by `loadOrderPdf`. Instants are `Date`s, calendar days `YYYY-MM-DD`. */
export interface OrderPdfModel {
  club: { name: string; legalName: string | null; timezone: string; standardNote: string | null };
  orderer: { name: string | null; phone: string | null; email: string | null };
  /** null while the edition is a draft */
  orderNumber: string | null;
  orderDate: string | null;
  supplier: { name: string; contactPerson: string | null; phone: string | null };
  event: { name: string; year: number };
  eventDate: string | null;
  handover: Handover;
  handoverAt: Date | null;
  returnAt: Date | null;
  location: string | null;
  invoiceRecipient: string | null;
  contactName: string | null;
  contactPhone: string | null;
  notes: string | null;
  lines: PdfLine[];
}

/** The logo as an attached file: the HTML references it by bare file name. */
export interface PdfLogo {
  fileName: string;
  contentType: string;
  data: Buffer;
}
