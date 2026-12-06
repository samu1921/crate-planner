import { describe, expect, it } from 'vitest';
import type { Locale } from '@crate-planner/domain';
import { translator } from '../src/i18n.js';
import { htmlToPdf } from '../src/pdf/gotenberg.js';
import type { OrderPdfModel } from '../src/pdf/model.js';
import { renderOrderHtml } from '../src/pdf/template.js';
import { EXAMPLE_LOGO_SVG, line, realistic, realisticLines, stress } from '../scripts/pdf-fixtures.js';
import { pageCount } from './pdf-helpers.js';

/** Against a real Gotenberg (`GOTENBERG_TEST_URL`): the page must stay one A4 sheet whatever the order looks like. */
const gotenbergUrl = process.env.GOTENBERG_TEST_URL;
const logo = { name: 'logo.svg', contentType: 'image/svg+xml', data: EXAMPLE_LOGO_SVG };

const render = async (model: OrderPdfModel, locale: Locale, withLogo = true) =>
  htmlToPdf(gotenbergUrl!, renderOrderHtml(model, translator(locale), locale, { logoFileName: withLogo ? logo.name : null }), withLogo ? [logo] : []);

const maxed: OrderPdfModel = {
  ...stress,
  notes: Array.from({ length: 8 }, (_, i) => `${i + 1}. ${'Bitte beachten: lange Anmerkung mit vielen Wörtern, damit der Platz knapp wird. '.repeat(3).trim()}`).join('\n').slice(0, 2000),
};

describe.skipIf(!gotenbergUrl)('order PDF against real Gotenberg', () => {
  const cases: Array<[string, OrderPdfModel]> = [
    ['realistic order (14 lines, logo)', realistic],
    ['stress case (25 lines, long notes)', stress],
    ['25 lines with notes at the 2000 character limit', maxed],
    ['no lines at all', { ...realistic, lines: [] }],
    ['a single line, no optional fields', { ...realistic, lines: [line('Bier', 0, 0, 'Export', 500, 20, 1)], notes: null, location: null, contactName: null, returnAt: null }],
    ['pickup draft', { ...realistic, orderNumber: null, handover: 'pickup' }],
    ['very long unbreakable words', { ...realistic, location: 'x'.repeat(200), notes: 'y'.repeat(300), invoiceRecipient: 'z'.repeat(150), lines: realisticLines }],
  ];

  for (const locale of ['de', 'en'] as const) {
    for (const [name, model] of cases) {
      it(`renders exactly one page: ${name} (${locale})`, async () => {
        const pdf = await render(model, locale);
        expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
        expect(pageCount(pdf)).toBe(1);
      });
    }
  }

  it('also renders without a logo', async () => {
    expect(pageCount(await render(realistic, 'de', false))).toBe(1);
  });

  it('the page counter sees overflow', async () => {
    const html = `<!doctype html><html><body>${'<p style="height:120mm">x</p>'.repeat(5)}</body></html>`;
    expect(pageCount(await htmlToPdf(gotenbergUrl!, html))).toBeGreaterThan(1);
  });
});
