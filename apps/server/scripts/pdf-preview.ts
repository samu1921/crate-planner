/**
 * Renders the example orders through a real Gotenberg and writes PDFs and PNG screenshots for design review.
 * Usage: GOTENBERG_URL=http://127.0.0.1:3299 npx tsx scripts/pdf-preview.ts <output-dir>
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locale } from '@crate-planner/domain';
import { translator } from '../src/i18n.js';
import { htmlToPdf, htmlToPng, type HtmlFile } from '../src/pdf/gotenberg.js';
import { renderOrderHtml } from '../src/pdf/template.js';
import { EXAMPLE_LOGO_SVG, realistic, stress } from './pdf-fixtures.js';

const gotenbergUrl = process.env.GOTENBERG_URL ?? 'http://127.0.0.1:3299';
const outDir = process.argv[2];
if (!outDir) throw new Error('Usage: pdf-preview.ts <output-dir>');
await mkdir(outDir, { recursive: true });

const logo: HtmlFile = { name: 'logo.svg', contentType: 'image/svg+xml', data: EXAMPLE_LOGO_SVG };
const cases: Array<[string, typeof realistic, Locale]> = [
  ['order-de', realistic, 'de'],
  ['order-en', realistic, 'en'],
  ['stress-de', stress, 'de'],
  ['stress-en', stress, 'en'],
  ['draft-pickup-de', { ...realistic, orderNumber: null, orderDate: null, handover: 'pickup', notes: null, orderer: { name: null, phone: null, email: null } }, 'de'],
];

for (const [name, model, locale] of cases) {
  const html = renderOrderHtml(model, translator(locale), locale, { logoFileName: logo.name });
  await writeFile(path.join(outDir, `${name}.pdf`), await htmlToPdf(gotenbergUrl, html, [logo]));
  await writeFile(path.join(outDir, `${name}.png`), await htmlToPng(gotenbergUrl, html, [logo]));
  console.log('wrote', name);
}
