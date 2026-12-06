import type { ArticleInfo, InvoiceDiscrepancy, InvoiceInput, InvoiceValidation, LineMatch } from '../types.js';
import { resolveHint } from './hint.js';
import { isDepositLine, toCents } from './parse.js';

const TOLERANCE_CENTS = 1;

/**
 * Deposit lines count towards the totals but are exempt from the quantity, package and volume checks: refunds
 * legitimately carry negative quantities and have no bottle content.
 */
export function validateInvoice(input: InvoiceInput, matches?: LineMatch[], articles?: ArticleInfo[]): InvoiceValidation {
  const discrepancies: InvoiceDiscrepancy[] = [];
  const depositLineIndexes: number[] = [];
  const matchByLine = new Map((matches ?? []).map((m) => [m.lineIndex, m]));
  const articleById = new Map((articles ?? []).map((a) => [a.id, a]));
  let linesTotalCents = 0;

  input.lines.forEach((line, lineIndex) => {
    const actualCents = toCents(line.lineTotal);
    linesTotalCents += actualCents;

    const expectedCents = Math.round(line.quantity * toCents(line.unitPrice));
    if (Math.abs(expectedCents - actualCents) > TOLERANCE_CENTS) {
      discrepancies.push({ kind: 'lineTotal', lineIndex, expectedCents, actualCents });
    }

    if (isDepositLine(line)) {
      depositLineIndexes.push(lineIndex);
      return;
    }

    if (!(line.quantity > 0)) discrepancies.push({ kind: 'nonPositiveQuantity', lineIndex });
    else if (!Number.isInteger(line.quantity)) discrepancies.push({ kind: 'fractionalQuantity', lineIndex });

    const match = matchByLine.get(lineIndex);
    const article = match?.status === 'matched' ? articleById.get(match.articleId) : undefined;
    if (!article) return;
    const hint = resolveHint(line);
    if (hint.kind === 'package' && hint.unitsPerPackage !== article.unitsPerPackage) {
      discrepancies.push({
        kind: 'packageMismatch',
        lineIndex,
        articleId: article.id,
        hintUnits: hint.unitsPerPackage!,
        articleUnits: article.unitsPerPackage,
      });
    }
    if (hint.volumeMl !== null && hint.volumeMl !== article.volumeMl) {
      discrepancies.push({
        kind: 'volumeMismatch',
        lineIndex,
        articleId: article.id,
        hintMl: hint.volumeMl,
        articleMl: article.volumeMl,
      });
    }
  });

  const invoiceTotalCents = toCents(input.total);
  if (Math.abs(linesTotalCents - invoiceTotalCents) > TOLERANCE_CENTS) {
    discrepancies.push({ kind: 'invoiceTotal', expectedCents: linesTotalCents, actualCents: invoiceTotalCents });
  }

  return { ok: discrepancies.length === 0, discrepancies, depositLineIndexes, linesTotalCents, invoiceTotalCents };
}
