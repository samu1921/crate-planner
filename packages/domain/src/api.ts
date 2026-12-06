/**
 * Function signatures of `packages/domain` (Phase 0 contract). Implementations live in their own modules
 * (`forecast.ts`, `history.ts`, `invoice/*.ts`, `describe.ts`, `format.ts`) and are re-exported from
 * `index.ts` under exactly these names. Every function is pure and deterministic.
 */
import type {
  AliasInfo,
  ArticleConsumption,
  ArticleInfo,
  CategoryInfo,
  CategoryTrace,
  EditionStatus,
  EventHistory,
  ForecastLine,
  ForecastRequest,
  ForecastResult,
  HistoryEdition,
  Id,
  InvoiceInput,
  InvoiceValidation,
  LineMatch,
  Locale,
  ParsedPackage,
  VarietyInfo,
} from './types.js';

/** Translation function injected by the caller (vue-i18n `t` on the web, the server's catalog formatter). */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface DomainApi {
  // --- forecast.ts ---
  /** The three-level forecast (category litres → variety shares → packages). Never throws for data gaps:
   *  returns status `needsInput` with `missing` instead. Throws only on contract violations (unknown ids). */
  forecast(request: ForecastRequest): ForecastResult;

  // --- history.ts ---
  /** Ordered vs. consumed per category/variety and edition, newest edition first. */
  buildEventHistory(input: {
    eventId: Id;
    editions: {
      editionId: Id;
      year: number;
      eventDate: string | null;
      status: EditionStatus;
      headcount: number | null;
      orderAssumed: boolean;
      lines: { articleId: Id; orderedPackages: number; consumedUnits: number | null; soldOut: boolean }[];
    }[];
    articles: ArticleInfo[];
    varieties: VarietyInfo[];
    categories: CategoryInfo[];
  }): EventHistory;

  /** Forecast input from one settled edition's order lines: consumed ml per variety (Σ consumedUnits × volumeMl,
   *  lines with null consumption count as 0), soldOut if any line of the variety is sold out. Varieties of all
   *  lines appear, also with 0 ml (ordered but nothing consumed). */
  toHistoryEdition(
    edition: { editionId: Id; eventId: Id; year: number; eventDate: string | null; headcount: number | null },
    lines: { articleId: Id; consumedUnits: number | null; soldOut: boolean }[],
    articles: ArticleInfo[],
  ): HistoryEdition;
  /** Automatic sold-out rule: ordered > 0 and consumed ≥ ordered × units per package. */
  isSoldOut(orderedPackages: number, unitsPerPackage: number, consumedUnits: number | null): boolean;

  // --- invoice/parse.ts ---
  /** "20 x 0,50 l" → package 20 × 500 ml; "0,50 l" → single 500 ml; "Pet 12 x 1,00 l" → package, container pet.
   *  Accepts comma or dot decimals, "x"/"×", optional "l"/"ltr"/"ml". */
  parsePackageHint(text: string): ParsedPackage;
  /** Decimal amount as printed → integer cents (half-up). */
  toCents(amount: number): number;
  /** Pfand / Leergut / Deposit lines. */
  isDepositLine(line: { description: string }): boolean;
  /** Lower-case, umlauts folded (ä→ae, ß→ss), package hint and punctuation removed, whitespace collapsed. */
  normalizeArticleName(description: string): string;

  // --- invoice/validate.ts ---
  /** Arithmetic checks (qty × price = total ± 1 cent, sum = invoice total ± 1 cent) and, when matches are
   *  given, package/volume plausibility against the matched articles. */
  validateInvoice(input: InvoiceInput, matches?: LineMatch[], articles?: ArticleInfo[]): InvoiceValidation;

  // --- invoice/match.ts ---
  /** alias (article no., then normalised name) → exact supplier article no. → fuzzy name (trigram Dice,
   *  volume must agree). Fuzzy auto-matches only at score ≥ 0.85 with a margin of ≥ 0.1 to the runner-up;
   *  otherwise the line is unmatched with up to 5 candidates. Only articles of `input.supplierId`. */
  matchInvoiceLines(input: InvoiceInput, context: { articles: ArticleInfo[]; aliases: AliasInfo[] }): LineMatch[];

  // --- invoice/aggregate.ts ---
  /** Bottles per article: package lines × units per package (from the hint, else the article) + single lines.
   *  Requires every non-deposit line to be matched (throws otherwise). */
  aggregateConsumption(input: InvoiceInput, matches: LineMatch[], articles: ArticleInfo[]): ArticleConsumption[];

  // --- describe.ts ---
  /** "Bier: 36,1 l Basis (2025/2024) → +25 % Puffer → 45,1 l" in the caller's locale. */
  describeCategoryTrace(trace: CategoryTrace, names: { category: string }, t: Translate, locale: Locale): string;
  /** "Export 81 % → 36,4 l → 4 Kisten (20 × 0,5 l)" */
  describeForecastLine(line: ForecastLine, names: { variety: string; article: string; packageLabel: string }, t: Translate, locale: Locale): string;

  // --- format.ts ---
  /** "20 × 0.5 l" / "20 × 0,5 l"; "1.0 l" for unitsPerPackage 1. Used when an article has no own label. */
  packageLabel(article: Pick<ArticleInfo, 'volumeMl' | 'unitsPerPackage'>, locale: Locale): string;
  /** `${prefix}-${YYYYMMDD}` of the order date; "-2", "-3" … appended while taken. */
  nextOrderNumber(prefix: string, orderDate: string, taken: readonly string[]): string;
}
