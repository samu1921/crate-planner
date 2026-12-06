import { describe, expect, it } from 'vitest';
import { aggregateConsumption, matchInvoiceLines, normalizeArticleName, validateInvoice } from '../../src/index.js';
import type { AliasInfo, ArticleInfo, InvoiceInput, LineMatch } from '../../src/index.js';
import { SUPPLIER_ID, articles } from '../fixtures/club.js';
import { AMBIGUOUS_COLA_MIX, aliasesFor, invoiceOf, line, realConsumption, realInvoice, withoutArticleNumbers } from '../fixtures/invoices.js';

const ctx = (aliases: AliasInfo[] = [], list: ArticleInfo[] = articles) => ({ articles: list, aliases });

function consumptionMap(invoice: InvoiceInput, aliases: AliasInfo[] = []): Record<string, number> {
  const matches = matchInvoiceLines(invoice, ctx(aliases));
  return Object.fromEntries(aggregateConsumption(invoice, matches, articles).map((c) => [c.articleId, c.units]));
}

describe.each([2024, 2025])('real invoice %i end to end', (year) => {
  const invoice = realInvoice(year);

  it('matches every line via the article number without aliases', () => {
    const matches = matchInvoiceLines(invoice, ctx());
    expect(matches).toHaveLength(invoice.lines.length);
    for (const m of matches) expect(m).toMatchObject({ status: 'matched', via: 'articleNo', score: 1 });
  });

  it('validates without discrepancies and with the printed total', () => {
    const matches = matchInvoiceLines(invoice, ctx());
    const result = validateInvoice(invoice, matches, articles);
    expect(result.discrepancies).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.invoiceTotalCents).toBe(year === 2024 ? 19424 : 23238);
    expect(result.linesTotalCents).toBe(result.invoiceTotalCents);
  });

  it('reproduces the hand-computed consumption exactly', () => {
    expect(consumptionMap(invoice)).toEqual(realConsumption(year));
  });
});

describe('aggregateConsumption details', () => {
  it('sums crates and singles of the same article and lists both lines', () => {
    const invoice = realInvoice(2025);
    const result = aggregateConsumption(invoice, matchInvoiceLines(invoice, ctx()), articles);
    expect(result.find((c) => c.articleId === 'art-536')).toEqual({ articleId: 'art-536', units: 57, lineIndexes: [11, 12] });
    expect(result.find((c) => c.articleId === 'art-7605')).toEqual({ articleId: 'art-7605', units: 43, lineIndexes: [3, 4] });
  });

  it('is sorted by the first line of each article', () => {
    const invoice = realInvoice(2025);
    const result = aggregateConsumption(invoice, matchInvoiceLines(invoice, ctx()), articles);
    const firsts = result.map((c) => c.lineIndexes[0]!);
    expect(firsts).toEqual([...firsts].sort((a, b) => a - b));
  });

  it('excludes deposit lines from consumption but not from the invoice total', () => {
    const invoice = invoiceOf([
      line({ supplierArticleNo: '536', description: 'Kaiser Export', packageHint: '20 x 0,50 l', quantity: 2, unitPrice: 18.49 }),
      line({ description: 'Kastenpfand', quantity: 2, unitPrice: 3.1 }),
      line({ description: 'Flaschenpfand 0,08', quantity: 40, unitPrice: 0.08 }),
    ]);
    const matches = matchInvoiceLines(invoice, ctx());
    expect(matches.map((m) => m.status)).toEqual(['matched', 'deposit', 'deposit']);
    const validation = validateInvoice(invoice, matches, articles);
    expect(validation.ok).toBe(true);
    expect(validation.depositLineIndexes).toEqual([1, 2]);
    expect(validation.linesTotalCents).toBe(3698 + 620 + 320);
    expect(aggregateConsumption(invoice, matches, articles)).toEqual([{ articleId: 'art-536', units: 40, lineIndexes: [0] }]);
  });

  it('takes the units from the hint, not the article', () => {
    const invoice = invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export', packageHint: '24 x 0,50 l', quantity: 2 })]);
    expect(consumptionMap(invoice)).toEqual({ 'art-536': 48 });
  });

  it('parses the description when the hint is missing', () => {
    const invoice = invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export 20 x 0,50 l', quantity: 3 })]);
    expect(consumptionMap(invoice)).toEqual({ 'art-536': 60 });
  });

  it('counts quantity as bottles when no hint can be read', () => {
    const invoice = invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export', quantity: 7 })]);
    expect(consumptionMap(invoice)).toEqual({ 'art-536': 7 });
  });

  it('throws for an unmatched line and for fractional or non-positive quantities', () => {
    const unmatched = invoiceOf([line({ description: 'Mystery drink', packageHint: '0,5 l' })]);
    expect(() => aggregateConsumption(unmatched, matchInvoiceLines(unmatched, ctx()), articles)).toThrow(/not matched/);

    for (const quantity of [1.5, 0, -2]) {
      const invoice = invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export', quantity, unitPrice: 1 })]);
      expect(() => aggregateConsumption(invoice, matchInvoiceLines(invoice, ctx()), articles)).toThrow(/quantity/);
    }
  });

  it('throws when a match points at an unknown article', () => {
    const invoice = invoiceOf([line({ description: 'x', packageHint: '0,5 l' })]);
    const matches: LineMatch[] = [{ lineIndex: 0, status: 'matched', articleId: 'ghost', via: 'alias', score: 1 }];
    expect(() => aggregateConsumption(invoice, matches, articles)).toThrow(/unknown article/);
  });
});

describe('validateInvoice discrepancies', () => {
  const base = () =>
    line({ supplierArticleNo: '536', description: 'Kaiser Export', packageHint: '20 x 0,50 l', quantity: 2, unitPrice: 18.49 });

  it('flags a wrong line total but accepts one cent of rounding', () => {
    const wrong = invoiceOf([{ ...base(), lineTotal: 37.5 }]);
    expect(validateInvoice(wrong).discrepancies).toContainEqual({ kind: 'lineTotal', lineIndex: 0, expectedCents: 3698, actualCents: 3750 });

    expect(validateInvoice(invoiceOf([{ ...base(), lineTotal: 36.99 }])).ok).toBe(true);
    expect(validateInvoice(invoiceOf([{ ...base(), lineTotal: 37.0 }])).ok).toBe(false);
  });

  it('flags a wrong grand total', () => {
    const invoice = { ...invoiceOf([base()]), total: 40 };
    expect(validateInvoice(invoice)).toMatchObject({
      ok: false,
      discrepancies: [{ kind: 'invoiceTotal', expectedCents: 3698, actualCents: 4000 }],
    });
  });

  it('flags zero, negative and fractional quantities', () => {
    const invoice = invoiceOf([
      line({ description: 'A 0,5 l', quantity: 0, unitPrice: 1 }),
      line({ description: 'B 0,5 l', quantity: -3, unitPrice: 1 }),
      line({ description: 'C 0,5 l', quantity: 1.5, unitPrice: 2 }),
    ]);
    const kinds = validateInvoice(invoice).discrepancies.map((d) => [d.kind, 'lineIndex' in d ? d.lineIndex : -1]);
    expect(kinds).toEqual([
      ['nonPositiveQuantity', 0],
      ['nonPositiveQuantity', 1],
      ['fractionalQuantity', 2],
    ]);
  });

  it('flags a 24-hint on a 20-bottle article and a wrong volume, and reports everything at once', () => {
    const invoice = invoiceOf(
      [
        line({ supplierArticleNo: '536', description: 'Kaiser Export', packageHint: '24 x 0,50 l', unitPrice: 18.49 }),
        line({ supplierArticleNo: '536', description: 'Kaiser Export', packageHint: '20 x 0,33 l', unitPrice: 18.49 }),
        { ...line({ supplierArticleNo: '1883', description: 'Kaiser Kellerpils', packageHint: '20 x 0,33 l' }), lineTotal: 1 },
      ],
      1,
    );
    const result = validateInvoice(invoice, matchInvoiceLines(invoice, ctx()), articles);
    expect(result.discrepancies).toEqual([
      { kind: 'packageMismatch', lineIndex: 0, articleId: 'art-536', hintUnits: 24, articleUnits: 20 },
      { kind: 'volumeMismatch', lineIndex: 1, articleId: 'art-536', hintMl: 330, articleMl: 500 },
      { kind: 'lineTotal', lineIndex: 2, expectedCents: 1000, actualCents: 100 },
      { kind: 'invoiceTotal', expectedCents: 1849 + 1849 + 100, actualCents: 100 },
    ]);
    expect(result.ok).toBe(false);
  });

  it('skips package and volume checks without matches and for deposit lines', () => {
    const invoice = invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export', packageHint: '24 x 0,33 l' })]);
    expect(validateInvoice(invoice).ok).toBe(true);

    const deposit = invoiceOf([line({ description: 'Kastenpfand 24 x 0,33 l', quantity: -2, unitPrice: 3.1 })]);
    const result = validateInvoice(deposit, matchInvoiceLines(deposit, ctx()), articles);
    expect(result.ok).toBe(true);
    expect(result.depositLineIndexes).toEqual([0]);
    expect(result.linesTotalCents).toBe(-620);
  });

  it('checks a singles line only for the volume', () => {
    const invoice = invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export', packageHint: '0,50 l', quantity: 17, unitPrice: 1 })]);
    expect(validateInvoice(invoice, matchInvoiceLines(invoice, ctx()), articles).ok).toBe(true);
  });

  it('handles messy article numbers and hints from photographed invoices', () => {
    const invoice = invoiceOf([
      line({ supplierArticleNo: ' 00536 ', description: 'Kaiser  Export', packageHint: '20 × 0,50 L', quantity: 1, unitPrice: 18.49 }),
      line({ supplierArticleNo: '7 605', description: 'Krumbach Classic PET', packageHint: 'Pet 20x0.5l', quantity: 1, unitPrice: 8.99 }),
    ]);
    const matches = matchInvoiceLines(invoice, ctx());
    expect(matches.map((m) => (m.status === 'matched' ? m.articleId : m.status))).toEqual(['art-536', 'art-7605']);
    expect(validateInvoice(invoice, matches, articles).ok).toBe(true);
  });
});

describe('matchInvoiceLines without article numbers', () => {
  it('fuzzy-matches the real invoices, tolerating the abbreviated wine names', () => {
    for (const year of [2024, 2025]) {
      const invoice = withoutArticleNumbers(realInvoice(year));
      for (const m of matchInvoiceLines(invoice, ctx())) expect(m).toMatchObject({ status: 'matched', via: 'fuzzy' });
      expect(consumptionMap(invoice)).toEqual(realConsumption(year));
    }
    const wine = matchInvoiceLines(withoutArticleNumbers(realInvoice(2024)), ctx())[10]!;
    expect(wine).toMatchObject({ articleId: 'art-10126' });
    expect(wine.status === 'matched' && wine.score).toBeGreaterThanOrEqual(0.85);
  });

  it('returns two equally good candidates as unmatched with candidates and varieties', () => {
    const [m] = matchInvoiceLines(invoiceOf([AMBIGUOUS_COLA_MIX]), ctx());
    if (m?.status !== 'unmatched') throw new Error(`expected unmatched, got ${JSON.stringify(m)}`);
    expect(m.candidates.slice(0, 2).map((c) => c.articleId).sort()).toEqual(['art-538', 'art-732']);
    expect(m.candidates.length).toBeLessThanOrEqual(5);
    expect(m.candidates.every((c) => c.score >= 0 && c.score <= 1)).toBe(true);
    expect(m.candidateVarietyIds[0]).toBe('var-cola-mix');
    // other 0.5 l varieties are offered after the name-based ones
    expect(m.candidateVarietyIds).toContain('var-mineralwasser');
    expect(new Set(m.candidateVarietyIds).size).toBe(m.candidateVarietyIds.length);
  });

  it('does not auto-match below the score threshold', () => {
    const [m] = matchInvoiceLines(invoiceOf([line({ description: 'Kaiser Export Spezial Edition', packageHint: '20 x 0,50 l' })]), ctx());
    if (m?.status !== 'unmatched') throw new Error(`expected unmatched, got ${JSON.stringify(m)}`);
    expect(m.candidates[0]?.articleId).toBe('art-536');
  });

  it('requires the volume to agree for a fuzzy match', () => {
    const [m] = matchInvoiceLines(invoiceOf([line({ description: 'Kaiser Export', packageHint: '20 x 0,33 l' })]), ctx());
    if (m?.status !== 'unmatched') throw new Error(`expected unmatched, got ${JSON.stringify(m)}`);
    // volume-compatible articles come first even though art-536 has the better name
    expect(m.candidates[0]?.articleId).not.toBe('art-536');
    expect(m.candidates.map((c) => c.articleId)).toContain('art-536');
  });

  it('matches when the volume is unknown and the name is unambiguous', () => {
    const [m] = matchInvoiceLines(invoiceOf([line({ description: 'Wildbadquelle Classic' })]), ctx());
    expect(m).toMatchObject({ status: 'matched', articleId: 'art-33105', via: 'fuzzy' });
  });

  it('applies the 0.1 margin to the runner-up', () => {
    const near: ArticleInfo[] = [
      { ...articles[0]!, id: 'a', supplierArticleNo: null, name: 'Alpenquelle Medium Classic', volumeMl: 500 },
      { ...articles[0]!, id: 'b', supplierArticleNo: null, name: 'Alpenquelle Medium Classik', volumeMl: 500 },
    ];
    const invoice = invoiceOf([line({ description: 'Alpenquelle Medium Classic', packageHint: '0,5 l' })]);
    const [m] = matchInvoiceLines(invoice, ctx([], near));
    if (m?.status !== 'unmatched') throw new Error(`expected unmatched, got ${JSON.stringify(m)}`);
    expect(m.candidates.map((c) => c.articleId).sort()).toEqual(['a', 'b']);

    const [clear] = matchInvoiceLines(invoice, ctx([], [near[0]!, { ...near[1]!, name: 'Gebirgswasser Naturell' }]));
    expect(clear).toMatchObject({ status: 'matched', articleId: 'a', via: 'fuzzy' });
  });

  it('matches everything via alias once the user confirmed the names', () => {
    const invoice = withoutArticleNumbers(realInvoice(2025));
    const aliases = aliasesFor(
      articles,
      Object.fromEntries(
        realInvoice(2025).lines.map((l) => [normalizeArticleName(l.description), articles.find((a) => a.supplierArticleNo === l.supplierArticleNo)!.id]),
      ),
    );
    for (const m of matchInvoiceLines(invoice, ctx(aliases))) expect(m).toMatchObject({ status: 'matched', via: 'alias', score: 1 });
    expect(consumptionMap(invoice, aliases)).toEqual(realConsumption(2025));
  });

  it('resolves the ambiguous line through a confirmed alias', () => {
    const aliases = aliasesFor(articles, { [normalizeArticleName('Cola Mix')]: 'art-732' });
    const [m] = matchInvoiceLines(invoiceOf([AMBIGUOUS_COLA_MIX]), ctx(aliases));
    expect(m).toMatchObject({ status: 'matched', articleId: 'art-732', via: 'alias' });
  });
});

describe('matchInvoiceLines order and isolation', () => {
  it('prefers an alias over the exact article number', () => {
    const alias: AliasInfo = { supplierId: SUPPLIER_ID, supplierArticleNo: '536', normalizedName: null, articleId: 'art-620' };
    const [m] = matchInvoiceLines(invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export' })]), ctx([alias]));
    expect(m).toMatchObject({ articleId: 'art-620', via: 'alias' });
  });

  it('matches article numbers ignoring spaces and leading zeros', () => {
    const alias: AliasInfo = { supplierId: SUPPLIER_ID, supplierArticleNo: '0099', normalizedName: null, articleId: 'art-620' };
    const [m] = matchInvoiceLines(invoiceOf([line({ supplierArticleNo: ' 99 ', description: 'whatever' })]), ctx([alias]));
    expect(m).toMatchObject({ articleId: 'art-620', via: 'alias' });
  });

  it('ignores articles and aliases of other suppliers', () => {
    const foreign: ArticleInfo[] = [...articles, { ...articles[1]!, id: 'foreign', supplierId: 'sup-2' }];
    const foreignAlias: AliasInfo = { supplierId: 'sup-2', supplierArticleNo: '999', normalizedName: null, articleId: 'foreign' };
    const invoice = invoiceOf([line({ supplierArticleNo: '999', description: 'Kaiser Export', packageHint: '0,5 l' })]);
    const [mine] = matchInvoiceLines(invoice, ctx([foreignAlias], foreign));
    expect(mine).toMatchObject({ articleId: 'art-536', via: 'fuzzy' });

    const [theirs] = matchInvoiceLines({ ...invoice, supplierId: 'sup-2' }, ctx([foreignAlias], foreign));
    expect(theirs).toMatchObject({ articleId: 'foreign', via: 'alias' });

    const unknownSupplier = invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export' })], undefined, 'sup-3');
    expect(matchInvoiceLines(unknownSupplier, ctx([foreignAlias], foreign))[0]?.status).toBe('unmatched');
  });

  it('lets inactive articles match by number and alias but not fuzzily', () => {
    const inactive = articles.map((a) => (a.id === 'art-536' ? { ...a, active: false } : a));
    const byNo = matchInvoiceLines(invoiceOf([line({ supplierArticleNo: '536', description: 'Kaiser Export' })]), ctx([], inactive));
    expect(byNo[0]).toMatchObject({ articleId: 'art-536', via: 'articleNo' });

    const alias: AliasInfo = { supplierId: SUPPLIER_ID, supplierArticleNo: null, normalizedName: 'kaiser export', articleId: 'art-536' };
    const byAlias = matchInvoiceLines(invoiceOf([line({ description: 'Kaiser Export' })]), ctx([alias], inactive));
    expect(byAlias[0]).toMatchObject({ articleId: 'art-536', via: 'alias' });

    const [fuzzy] = matchInvoiceLines(invoiceOf([line({ description: 'Kaiser Export', packageHint: '0,5 l' })]), ctx([], inactive));
    if (fuzzy?.status !== 'unmatched') throw new Error(`expected unmatched, got ${JSON.stringify(fuzzy)}`);
    expect(fuzzy.candidates.map((c) => c.articleId)).not.toContain('art-536');
  });

  it('falls back to the name when an article number is shared by two articles', () => {
    const dup: ArticleInfo[] = [
      { ...articles[0]!, id: 'd1', supplierArticleNo: '5', name: 'Alpha Braeu' },
      { ...articles[0]!, id: 'd2', supplierArticleNo: '005', name: 'Beta Braeu' },
    ];
    const [m] = matchInvoiceLines(invoiceOf([line({ supplierArticleNo: '5', description: 'Alpha Braeu', packageHint: '0,5 l' })]), ctx([], dup));
    expect(m).toMatchObject({ articleId: 'd1', via: 'fuzzy' });
  });

  it('is deterministic, independent of article order, and does not mutate its input', () => {
    const invoice = withoutArticleNumbers(realInvoice(2024));
    const snapshot = JSON.stringify([invoice, articles]);
    const first = matchInvoiceLines(invoice, ctx());
    expect(matchInvoiceLines(invoice, ctx([], [...articles].reverse()))).toEqual(first);
    expect(JSON.stringify([invoice, articles])).toBe(snapshot);
  });
});
