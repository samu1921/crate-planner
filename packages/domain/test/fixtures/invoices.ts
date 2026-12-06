/** Extra invoice cases for the invoice pipeline tests; builds on the shared club fixture. */
import type { AliasInfo, ArticleInfo, InvoiceInput, InvoiceLineInput } from '../../src/types.js';
import { SUPPLIER_ID, editions } from './club.js';

export function realInvoice(year: number): InvoiceInput {
  const invoice = editions.find((e) => e.year === year)?.invoice;
  if (!invoice) throw new Error(`no invoice for ${year}`);
  return invoice;
}

export function realConsumption(year: number): Record<string, number> {
  const consumed = editions.find((e) => e.year === year)?.consumedUnits;
  if (!consumed) throw new Error(`no consumption for ${year}`);
  return consumed;
}

/** Same invoice as the supplier prints it without an article number column. */
export function withoutArticleNumbers(invoice: InvoiceInput): InvoiceInput {
  return { ...invoice, lines: invoice.lines.map((l) => ({ ...l, supplierArticleNo: null })) };
}

export function line(partial: Partial<InvoiceLineInput> & { description: string }): InvoiceLineInput {
  const quantity = partial.quantity ?? 1;
  const unitPrice = partial.unitPrice ?? 10;
  return { quantity, unitPrice, lineTotal: Math.round(quantity * unitPrice * 100) / 100, ...partial };
}

export function invoiceOf(lines: InvoiceLineInput[], total?: number, supplierId = SUPPLIER_ID): InvoiceInput {
  const sum = Math.round(lines.reduce((s, l) => s + l.lineTotal * 100, 0)) / 100;
  return { supplierId, lines, total: total ?? sum };
}

/** Descriptions as a user-written invoice might spell the Cola Mix lines: two articles are equally close. */
export const AMBIGUOUS_COLA_MIX = line({ description: 'Cola Mix', packageHint: '20 x 0,50 l', unitPrice: 9 });

export function aliasesFor(articles: ArticleInfo[], names: Record<string, string>): AliasInfo[] {
  return Object.entries(names).map(([normalizedName, articleId]) => ({
    supplierId: articles.find((a) => a.id === articleId)!.supplierId,
    supplierArticleNo: null,
    normalizedName,
    articleId,
  }));
}
