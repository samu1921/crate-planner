import { packageLabel, type Locale, type Translate } from '@crate-planner/domain';
import type { OrderPdfModel, PdfLine } from './model.js';

/**
 * The order as one self-contained A4 HTML page: inline CSS, no scripts, no web fonts (Gotenberg runs without
 * JavaScript and without internet). The font stack only lists families the Gotenberg image ships.
 * Pure: the same model, translator and locale always produce the same string.
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

// de: "Fr., 11.12.2026"; en uses the unambiguous day-month-name order because the club is not American.
const dateOptions = (locale: Locale, weekday: boolean): Intl.DateTimeFormatOptions =>
  locale === 'de'
    ? { ...(weekday && { weekday: 'short' }), day: '2-digit', month: '2-digit', year: 'numeric' }
    : { ...(weekday && { weekday: 'short' }), day: 'numeric', month: 'short', year: 'numeric' };
const intlLocale = (locale: Locale) => (locale === 'de' ? 'de-DE' : 'en-GB');

/** A calendar day (`YYYY-MM-DD`) without any zone shift. */
export function formatDay(isoDate: string, locale: Locale, weekday = true): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { ...dateOptions(locale, weekday), timeZone: 'UTC' }).format(new Date(Date.UTC(year!, month! - 1, day!)));
}

/** "Fr., 11.12.2026, 16:00 Uhr" in the club's zone. */
export function formatMoment(instant: Date, locale: Locale, timeZone: string, t: Translate): string {
  const date = new Intl.DateTimeFormat(intlLocale(locale), { ...dateOptions(locale, true), timeZone }).format(instant);
  const time = new Intl.DateTimeFormat(intlLocale(locale), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(instant);
  return t('pdf.dateTime', { date, time });
}

/** Category order, then variety order, then article name: the sequence the supplier's catalogue is read in. */
export function sortLines(lines: readonly PdfLine[], locale: Locale): PdfLine[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  return [...lines].sort(
    (a, b) =>
      a.categorySortOrder - b.categorySortOrder ||
      collator.compare(a.categoryName, b.categoryName) ||
      a.varietySortOrder - b.varietySortOrder ||
      collator.compare(a.articleName, b.articleName),
  );
}

const quantity = (line: Pick<PdfLine, 'unitsPerPackage'>, count: number, t: Translate) =>
  t(line.unitsPerPackage === 1 ? 'units.bottles' : 'units.packages', { count });

/** "14 Kisten · 24 Flaschen": crates and single bottles are never added together. */
export function totalLabel(lines: readonly PdfLine[], t: Translate): string {
  const crates = lines.filter((l) => l.unitsPerPackage !== 1).reduce((sum, l) => sum + l.packages, 0);
  const bottles = lines.filter((l) => l.unitsPerPackage === 1).reduce((sum, l) => sum + l.packages, 0);
  return [crates > 0 && t('units.packages', { count: crates }), bottles > 0 && t('units.bottles', { count: bottles })].filter(Boolean).join(' · ');
}

/** Smaller type and tighter rows for longer orders, so the page never spills over. */
export function densityClass(lineCount: number, textLength: number): 'd1' | 'd2' | 'd3' | 'd4' | 'd5' {
  // Notes (and a long location) cost roughly one table row per 80 characters.
  const load = lineCount + Math.ceil(textLength / 80);
  if (load <= 15) return 'd1';
  if (load <= 21) return 'd2';
  if (load <= 28) return 'd3';
  if (load <= 35) return 'd4';
  return 'd5';
}

const CSS = `
@page { size: 210mm 297mm; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
:root { --ink: #1c2430; --muted: #5d6875; --rule: #d5dae0; --accent: #1f4e79; --tint: #eef2f6; }
html, body { background: #fff; }
body { font-family: "Liberation Sans", Arial, "Helvetica Neue", "Noto Sans", "DejaVu Sans", sans-serif; color: var(--ink); font-size: 10pt; line-height: 1.35; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { position: relative; width: 210mm; height: 297mm; padding: 13mm 15mm 20mm; }
.d1 { --fs: 10pt; --pad: 1.8mm; --gap: 6mm; --nfs: 9.5pt; --lh: 1.35; --fact: 10.5pt; --fact-strong: 12pt; --event: 15pt; --facts-pad: 3.5mm; --facts-row: 2.6mm; --logo: 16mm; }
.d2 { --fs: 9.5pt; --pad: 1.25mm; --gap: 5mm; --nfs: 9pt; --lh: 1.3; --fact: 10.5pt; --fact-strong: 12pt; --event: 15pt; --facts-pad: 3.5mm; --facts-row: 2.4mm; --logo: 16mm; }
.d3 { --fs: 9pt; --pad: 0.8mm; --gap: 4mm; --nfs: 8.5pt; --lh: 1.25; --fact: 10pt; --fact-strong: 11pt; --event: 14pt; --facts-pad: 2.8mm; --facts-row: 1.8mm; --logo: 13mm; }
.d4 { --fs: 8.5pt; --pad: 0.5mm; --gap: 3.2mm; --nfs: 8pt; --lh: 1.2; --fact: 9.5pt; --fact-strong: 10.5pt; --event: 13pt; --facts-pad: 2.2mm; --facts-row: 1.4mm; --logo: 11mm; }
.d5 { --fs: 8pt; --pad: 0.3mm; --gap: 2.6mm; --nfs: 7.5pt; --lh: 1.15; --fact: 9pt; --fact-strong: 10pt; --event: 12pt; --facts-pad: 1.8mm; --facts-row: 1mm; --logo: 10mm; }
.label { font-size: 7.5pt; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
header { display: flex; justify-content: space-between; align-items: flex-start; gap: 8mm; padding-bottom: 4mm; border-bottom: 0.5mm solid var(--accent); }
.club { display: flex; align-items: center; gap: 4mm; min-width: 0; }
.club img { display: block; max-height: var(--logo); max-width: 38mm; object-fit: contain; }
.club-name { font-size: 13pt; font-weight: 700; line-height: 1.2; overflow-wrap: anywhere; }
.meta { text-align: right; flex: none; }
.doc-title { font-size: 20pt; font-weight: 700; color: var(--accent); line-height: 1.1; letter-spacing: 0.01em; }
.meta dl { margin-top: 1.5mm; display: grid; grid-template-columns: auto auto; column-gap: 3mm; justify-content: end; font-size: 9pt; }
.meta dt { color: var(--muted); }
.meta dd { font-weight: 700; }
.draft { display: inline-block; margin-top: 1.5mm; padding: 0.4mm 2.5mm; border: 0.3mm solid var(--muted); border-radius: 1mm; font-size: 8pt; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; margin-top: var(--gap); }
.party .name { font-weight: 700; font-size: 10.5pt; margin-top: 0.8mm; overflow-wrap: anywhere; }
.party div { overflow-wrap: anywhere; }
.facts { margin-top: var(--gap); background: var(--tint); border-left: 1.4mm solid var(--accent); padding: var(--facts-pad) 5mm calc(var(--facts-pad) + 0.5mm); }
.facts .event { font-size: var(--event); font-weight: 700; line-height: 1.2; margin-top: 0.5mm; overflow-wrap: anywhere; }
.facts dl { display: grid; grid-template-columns: 1fr 1fr; gap: var(--facts-row) 8mm; margin-top: calc(var(--facts-row) + 0.4mm); }
.facts dl > div { min-width: 0; }
.facts dt { font-size: 7.5pt; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
.facts dd { font-size: var(--fact); overflow-wrap: anywhere; white-space: pre-line; }
.facts .strong dd { font-weight: 700; font-size: var(--fact-strong); }
table { width: 100%; border-collapse: collapse; margin-top: var(--gap); font-size: var(--fs); line-height: var(--lh); }
th { text-align: left; font-size: 7.5pt; font-weight: 400; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); padding: 0 2mm 1.2mm 0; border-bottom: 0.4mm solid var(--ink); }
td { padding: var(--pad) 2mm var(--pad) 0; border-bottom: 0.2mm solid var(--rule); vertical-align: baseline; }
.num { text-align: right; padding-right: 0; white-space: nowrap; font-variant-numeric: tabular-nums; }
td.num { font-weight: 700; }
td.cat { width: 34mm; padding-right: 3mm; color: var(--muted); font-size: 0.85em; }
tr.first td { border-top: 0.3mm solid #9aa3ad; }
tr.first:first-child td { border-top: 0; }
td.pkg { white-space: nowrap; width: 30mm; }
.no { color: var(--muted); font-size: 0.85em; margin-left: 1.5mm; white-space: nowrap; }
tfoot td { border-bottom: 0; border-top: 0.4mm solid var(--ink); font-weight: 700; padding-top: 1.6mm; }
.notes { margin-top: var(--gap); font-size: var(--nfs); line-height: var(--lh); }
.notes .text { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 1mm; }
.notes .standard { margin-top: 1.5mm; color: var(--muted); font-style: italic; overflow-wrap: anywhere; }
footer { position: absolute; left: 15mm; right: 15mm; bottom: 10mm; padding-top: 2mm; border-top: 0.2mm solid var(--rule); text-align: center; font-size: 8pt; color: var(--muted); }
`;

export interface TemplateOptions {
  /** Bare file name of the attached logo (the file travels next to index.html); null prints no logo */
  logoFileName: string | null;
}

export function renderOrderHtml(model: OrderPdfModel, t: Translate, locale: Locale, options: TemplateOptions): string {
  const e = escapeHtml;
  const tz = model.club.timezone;
  const lines = sortLines(model.lines, locale);
  const standardNote = model.club.standardNote ?? t('pdf.defaultStandardNote');
  const isPickup = model.handover === 'pickup';

  const logo = options.logoFileName ? `<img src="${e(options.logoFileName)}" alt="">` : '';

  const metaRows = [
    model.orderNumber ? `<dt>${e(t('pdf.orderNumber'))}</dt><dd>${e(model.orderNumber)}</dd>` : '',
    model.orderDate ? `<dt>${e(t('pdf.orderDate'))}</dt><dd>${e(formatDay(model.orderDate, locale, false))}</dd>` : '',
  ].join('');
  const meta = `<div class="meta"><div class="doc-title">${e(t('pdf.title'))}</div>${metaRows ? `<dl>${metaRows}</dl>` : ''}${
    model.orderNumber ? '' : `<div class="draft">${e(t('pdf.draft'))}</div>`
  }</div>`;

  const ordererLine = [model.orderer.phone && `${t('pdf.phone')} ${model.orderer.phone}`, model.orderer.email].filter(Boolean) as string[];
  const orderer =
    model.orderer.name || ordererLine.length
      ? `<div class="party"><div class="label">${e(t('pdf.orderedBy'))}</div>${model.orderer.name ? `<div class="name">${e(model.orderer.name)}</div>` : ''}${ordererLine.map((l) => `<div>${e(l)}</div>`).join('')}</div>`
      : '<div></div>';

  const supplier = model.supplier;
  const recipient = `<div class="party"><div class="label">${e(t('pdf.recipient'))}</div><div class="name">${e(supplier.name)}</div>${
    supplier.contactPerson ? `<div>${e(t('pdf.contactPerson'))}: ${e(supplier.contactPerson)}</div>` : ''
  }${supplier.phone ? `<div>${e(t('pdf.phone'))} ${e(supplier.phone)}</div>` : ''}</div>`;

  const onSite = [model.contactName, model.contactPhone].filter(Boolean).join(', ');
  const facts: Array<{ label: string; value: string; strong?: boolean }> = [];
  if (model.handoverAt) facts.push({ label: t(isPickup ? 'pdf.pickup' : 'pdf.delivery'), value: formatMoment(model.handoverAt, locale, tz, t), strong: true });
  if (model.eventDate) facts.push({ label: t('pdf.eventDate'), value: formatDay(model.eventDate, locale) });
  if (model.location) facts.push({ label: t('pdf.location'), value: model.location });
  if (model.invoiceRecipient) facts.push({ label: t('pdf.invoiceRecipient'), value: model.invoiceRecipient });
  if (onSite) facts.push({ label: t('pdf.onSiteContact'), value: onSite });
  if (model.returnAt) facts.push({ label: t(isPickup ? 'pdf.emptiesPickup' : 'pdf.emptiesDelivery'), value: formatMoment(model.returnAt, locale, tz, t) });
  const factsBlock = `<section class="facts"><div class="label">${e(t('pdf.event'))}</div><div class="event">${e(`${model.event.name} ${model.event.year}`)}</div>${
    facts.length
      ? `<dl>${facts.map((f) => `<div${f.strong ? ' class="strong"' : ''}><dt>${e(f.label)}</dt><dd>${e(f.value)}</dd></div>`).join('')}</dl>`
      : ''
  }</section>`;

  const rows = lines
    .map((line, i) => {
      const startsGroup = i === 0 || lines[i - 1]!.categoryName !== line.categoryName;
      const no = line.supplierArticleNo ? `<span class="no">${e(t('pdf.articleNo', { no: line.supplierArticleNo }))}</span>` : '';
      return `<tr${startsGroup ? ' class="first"' : ''}><td class="cat">${startsGroup ? e(line.categoryName) : ''}</td><td>${e(line.articleName)}${no}</td><td class="pkg">${e(
        line.packageLabel ?? packageLabel(line, locale),
      )}</td><td class="num">${e(quantity(line, line.packages, t))}</td></tr>`;
    })
    .join('');
  const table = lines.length
    ? `<table><thead><tr><th></th><th>${e(t('pdf.article'))}</th><th>${e(t('pdf.package'))}</th><th class="num">${e(t('pdf.quantity'))}</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td></td><td colspan="2">${e(
        t('pdf.total'),
      )}</td><td class="num">${e(totalLabel(lines, t))}</td></tr></tfoot></table>`
    : '';

  const notes = `<section class="notes"><div class="label">${e(t('pdf.notes'))}</div>${model.notes ? `<div class="text">${e(model.notes)}</div>` : ''}<div class="standard">${e(standardNote)}</div></section>`;

  const density = densityClass(lines.length, (model.notes?.length ?? 0) + (model.location?.length ?? 0));
  const title = [t('pdf.title'), model.orderNumber, model.event.name].filter(Boolean).join(' ');

  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><title>${e(title)}</title><style>${CSS}</style></head>
<body><div class="page ${density}">
<header><div class="club">${logo}<div class="club-name">${e(model.club.name)}</div></div>${meta}</header>
<div class="parties">${orderer}${recipient}</div>
${factsBlock}
${table}
${notes}
<footer>${e(model.club.legalName ?? model.club.name)}</footer>
</div></body></html>`;
}
