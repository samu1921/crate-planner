import type { AliasInfo, ArticleInfo, InvoiceInput, LineMatch, MatchCandidate } from '../types.js';
import { resolveHint } from './hint.js';
import { isDepositLine, normalizeArticleName } from './parse.js';

const AUTO_MATCH_SCORE = 0.85;
const AUTO_MATCH_MARGIN = 0.1;
const MAX_CANDIDATES = 5;
/** Below this a candidate is noise rather than a suggestion. */
const MIN_CANDIDATE_SCORE = 0.25;

/** Trim, drop inner whitespace and leading zeros ("00620", " 6 20" → "620"). Null when nothing is left. */
function normalizeArticleNo(no: string | null | undefined): string | null {
  if (!no) return null;
  const compact = no.replace(/\s+/g, '').toLowerCase();
  const stripped = compact.replace(/^0+(?=.)/, '');
  return stripped === '' ? null : stripped;
}

function trigramCounts(name: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of name.split(' ').filter(Boolean)) {
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) {
      const gram = padded.slice(i, i + 3);
      counts.set(gram, (counts.get(gram) ?? 0) + 1);
    }
  }
  return counts;
}

/** Sørensen–Dice coefficient over word-padded trigram multisets, 0..1. */
function diceScore(a: Map<string, number>, b: Map<string, number>): number {
  let totalA = 0;
  let totalB = 0;
  let overlap = 0;
  for (const n of a.values()) totalA += n;
  for (const n of b.values()) totalB += n;
  if (totalA + totalB === 0) return 0;
  for (const [gram, n] of a) overlap += Math.min(n, b.get(gram) ?? 0);
  return (2 * overlap) / (totalA + totalB);
}

const round4 = (n: number): number => Math.round(n * 10000) / 10000;

export function matchInvoiceLines(input: InvoiceInput, context: { articles: ArticleInfo[]; aliases: AliasInfo[] }): LineMatch[] {
  const articles = context.articles.filter((a) => a.supplierId === input.supplierId);
  const articleIds = new Set(articles.map((a) => a.id));
  const aliases = context.aliases.filter((a) => a.supplierId === input.supplierId && articleIds.has(a.articleId));

  const aliasByNo = new Map<string, string>();
  const aliasByName = new Map<string, string>();
  for (const alias of aliases) {
    const no = normalizeArticleNo(alias.supplierArticleNo);
    // First entry wins so the result does not depend on later duplicates.
    if (no && !aliasByNo.has(no)) aliasByNo.set(no, alias.articleId);
    if (alias.normalizedName && !aliasByName.has(alias.normalizedName)) aliasByName.set(alias.normalizedName, alias.articleId);
  }

  const articlesByNo = new Map<string, ArticleInfo[]>();
  for (const article of articles) {
    const no = normalizeArticleNo(article.supplierArticleNo);
    if (no) articlesByNo.set(no, [...(articlesByNo.get(no) ?? []), article]);
  }

  // Inactive articles stay matchable by alias/number (old invoices) but are never suggested.
  const fuzzyPool = articles
    .filter((a) => a.active)
    .map((article) => ({ article, grams: trigramCounts(normalizeArticleName(article.name)) }));

  return input.lines.map((line, lineIndex): LineMatch => {
    if (isDepositLine(line)) return { lineIndex, status: 'deposit' };

    const lineNo = normalizeArticleNo(line.supplierArticleNo);
    const name = normalizeArticleName(line.description);

    const aliasArticle = (lineNo && aliasByNo.get(lineNo)) || aliasByName.get(name);
    if (aliasArticle) return { lineIndex, status: 'matched', articleId: aliasArticle, via: 'alias', score: 1 };

    // An ambiguous number (two articles share it) is not an exact match: fall through to the name.
    const sameNo = lineNo ? articlesByNo.get(lineNo) : undefined;
    if (sameNo?.length === 1) return { lineIndex, status: 'matched', articleId: sameNo[0]!.id, via: 'articleNo', score: 1 };

    const lineGrams = trigramCounts(name);
    const lineMl = resolveHint(line).volumeMl;
    const scored = fuzzyPool
      .map(({ article, grams }) => ({
        article,
        score: diceScore(lineGrams, grams),
        compatible: lineMl === null || lineMl === article.volumeMl,
      }))
      .sort((a, b) => Number(b.compatible) - Number(a.compatible) || b.score - a.score || a.article.id.localeCompare(b.article.id));

    const compatible = scored.filter((s) => s.compatible);
    const best = compatible[0];
    const runnerUp = compatible[1]?.score ?? 0;
    if (best && best.score >= AUTO_MATCH_SCORE && best.score - runnerUp >= AUTO_MATCH_MARGIN) {
      return { lineIndex, status: 'matched', articleId: best.article.id, via: 'fuzzy', score: round4(best.score) };
    }

    const top = scored.filter((s) => s.score >= MIN_CANDIDATE_SCORE).slice(0, MAX_CANDIDATES);
    const candidates: MatchCandidate[] = top.map((s) => ({ articleId: s.article.id, score: round4(s.score) }));

    const varietyIds = new Set(top.map((s) => s.article.varietyId));
    // Same-volume varieties help when the name is unreadable but the bottle size is known.
    const sameVolume = scored
      .filter((s) => lineMl !== null && s.compatible && !varietyIds.has(s.article.varietyId))
      .sort((a, b) => b.score - a.score || a.article.varietyId.localeCompare(b.article.varietyId));
    for (const s of sameVolume) varietyIds.add(s.article.varietyId);

    return { lineIndex, status: 'unmatched', candidates, candidateVarietyIds: [...varietyIds] };
  });
}
