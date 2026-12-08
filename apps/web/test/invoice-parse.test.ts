import { describe, expect, it } from 'vitest';
import { parseDecimal, parsePastedLines } from '../src/components/invoice/parseInvoicePaste.js';

describe('parseDecimal', () => {
  it.each([
    ['18,49', 18.49],
    ['18.49', 18.49],
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['€ 12,50', 12.5],
    ['370,00 EUR', 370],
    ['1.200', 1200],
    ['-5,00', -5],
    ['20', 20],
  ])('reads %s as %s', (text, value) => expect(parseDecimal(text)).toBe(value));

  it.each(['', 'abc', '1,2,3', '12 kg', '--'])('rejects %j', (text) => expect(parseDecimal(text)).toBeNull());
});

describe('parsePastedLines', () => {
  it('reads six columns with a header row, German numbers and a package column', () => {
    const text = [
      'Art.-Nr.\tBezeichnung\tMenge\tGebinde\tEinzelpreis\tGesamt',
      '536\tKaiser Export\t4\t20 x 0,50 l\t18,49\t73,96',
      '7020\tCoca-Cola\t2\t24 x 0,33 l\t15,90\t31,80',
    ].join('\n');
    const { lines, skipped } = parsePastedLines(text);
    expect(skipped).toBe(0);
    expect(lines).toEqual([
      { supplierArticleNo: '536', description: 'Kaiser Export', quantity: 4, packageHint: '20 x 0,50 l', unitPrice: 18.49, lineTotal: 73.96 },
      { supplierArticleNo: '7020', description: 'Coca-Cola', quantity: 2, packageHint: '24 x 0,33 l', unitPrice: 15.9, lineTotal: 31.8 },
    ]);
  });

  it('accepts five and four columns and calculates a missing price or total', () => {
    const { lines } = parsePastedLines('536\tKaiser Export\t4\t18,49\t73,96\nKellerpils\t3\t\t45,00\nWasser\t10\t0,80\t');
    expect(lines.map((l) => [l.supplierArticleNo, l.description, l.unitPrice, l.lineTotal])).toEqual([
      ['536', 'Kaiser Export', 18.49, 73.96],
      ['', 'Kellerpils', 15, 45],
      ['', 'Wasser', 0.8, 8],
    ]);
  });

  it('counts rows it cannot read and falls back to semicolons', () => {
    const { lines, skipped } = parsePastedLines('Bezeichnung;Menge;Preis;Summe\nKaiser Export;4;18,49;73,96\nnur Text\nPfand;x;1;1');
    expect(lines).toHaveLength(1);
    expect(skipped).toBe(2);
  });
});
