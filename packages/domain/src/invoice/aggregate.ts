import type { ArticleConsumption, ArticleInfo, InvoiceInput, LineMatch } from '../types.js';
import { resolveHint } from './hint.js';

/**
 * Package lines count `quantity × units per package` from the hint, everything else counts bottles (the contract
 * says quantity is bottles unless the hint names a package). Throws on unmatched lines and non-integer quantities:
 * validateInvoice reports those first, so reaching here with them is a caller bug.
 */
export function aggregateConsumption(input: InvoiceInput, matches: LineMatch[], articles: ArticleInfo[]): ArticleConsumption[] {
  const matchByLine = new Map(matches.map((m) => [m.lineIndex, m]));
  const knownArticles = new Set(articles.map((a) => a.id));
  const byArticle = new Map<string, ArticleConsumption>();

  input.lines.forEach((line, lineIndex) => {
    const match = matchByLine.get(lineIndex);
    if (!match || match.status === 'unmatched') throw new Error(`invoice line ${lineIndex} is not matched`);
    if (match.status === 'deposit') return;
    if (!knownArticles.has(match.articleId)) throw new Error(`invoice line ${lineIndex}: unknown article ${match.articleId}`);
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new Error(`invoice line ${lineIndex}: quantity must be a positive integer`);
    }

    const hint = resolveHint(line);
    const units = line.quantity * (hint.kind === 'package' ? hint.unitsPerPackage! : 1);
    const entry = byArticle.get(match.articleId) ?? { articleId: match.articleId, units: 0, lineIndexes: [] };
    entry.units += units;
    entry.lineIndexes.push(lineIndex);
    byArticle.set(match.articleId, entry);
  });

  // Map preserves insertion order, which is the order of each article's first line.
  return [...byArticle.values()];
}
