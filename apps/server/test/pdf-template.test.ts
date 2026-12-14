import { describe, expect, it } from 'vitest';
import type { Locale } from '@crate-planner/domain';
import { translator } from '../src/i18n.js';
import type { OrderPdfModel } from '../src/pdf/model.js';
import { densityClass, escapeHtml, formatMoment, renderOrderHtml, sortLines, totalLabel } from '../src/pdf/template.js';
import { base, line, realistic, realisticLines, stress } from '../scripts/pdf-fixtures.js';

const render = (model: OrderPdfModel, locale: Locale = 'de', logoFileName: string | null = null) =>
  renderOrderHtml(model, translator(locale), locale, { logoFileName });
const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('order PDF template', () => {
  it('renders German labels, dates and the delivery wording', () => {
    const html = render(realistic, 'de');
    const plain = text(html);
    expect(html).toContain('<html lang="de">');
    expect(plain).toContain('Bestellung');
    expect(plain).toContain('AB-20261101');
    expect(plain).toContain('01.11.2026');
    expect(plain).toContain('Lieferung');
    expect(plain).toContain('Fr., 11.12.2026, 16:00 Uhr');
    expect(plain).toContain('Sa., 12.12.2026');
    expect(plain).toContain('Abholung Leergut');
    expect(plain).toContain('Mo., 14.12.2026, 10:30 Uhr');
    expect(plain).toContain('Rechnung an');
    expect(plain).toContain('Max Mustermann, 0170 1234567');
    expect(plain).toContain('Musikverein Beispielstadt e.V., Musterweg 1');
  });

  it('renders English labels without any German label next to them', () => {
    const plain = text(render(realistic, 'en'));
    expect(plain).toContain('Order no.');
    expect(plain).toContain('Delivery');
    expect(plain).toContain('Contact on site');
    expect(plain).toContain('Collection of empties');
    expect(plain).toContain('Fri, 11 Dec 2026, 16:00');
    for (const german of ['Bestellung', 'Lieferung', 'Kisten', 'Flaschen', 'Hinweise', 'Entwurf']) expect(plain).not.toContain(german);
  });

  it('uses pickup wording for a pickup edition', () => {
    const model = { ...realistic, handover: 'pickup' as const };
    const de = text(render(model, 'de'));
    expect(de).toContain('Abholung');
    expect(de).toContain('Rückgabe Leergut');
    expect(de).not.toContain('Lieferung');
    const en = text(render(model, 'en'));
    expect(en).toContain('Pickup');
    expect(en).toContain('Return of empties');
    expect(en).not.toContain('Delivery');
  });

  it('prints times in the club zone on both sides of the daylight saving switch', () => {
    const t = translator('de');
    // Winter: UTC+1, summer: UTC+2; the switch in 2026 is on 29 March.
    expect(formatMoment(new Date('2026-03-28T15:00:00Z'), 'de', 'Europe/Berlin', t)).toContain('16:00 Uhr');
    expect(formatMoment(new Date('2026-03-29T15:00:00Z'), 'de', 'Europe/Berlin', t)).toContain('17:00 Uhr');
    expect(formatMoment(new Date('2026-07-01T14:00:00Z'), 'en', 'Europe/Berlin', translator('en'))).toContain('16:00');
    // The same instant on the other side of midnight in another zone
    expect(formatMoment(new Date('2026-12-11T23:30:00Z'), 'de', 'Europe/Berlin', t)).toContain('12.12.2026, 00:30 Uhr');
    expect(formatMoment(new Date('2026-12-11T23:30:00Z'), 'de', 'America/New_York', t)).toContain('11.12.2026, 18:30 Uhr');
  });

  it('omits empty optional fields together with their labels', () => {
    const sparse: OrderPdfModel = {
      ...realistic,
      orderer: { name: null, phone: null, email: null },
      eventDate: null,
      handoverAt: null,
      returnAt: null,
      location: null,
      invoiceRecipient: null,
      contactName: null,
      contactPhone: null,
      notes: null,
      supplier: { name: 'Getränke Muster', contactPerson: null, phone: null },
    };
    const plain = text(render(sparse, 'de'));
    for (const label of ['Besteller', 'Datum der Veranstaltung', 'Lieferung', 'Abholung Leergut', 'Ort', 'Rechnung an', 'Ansprechpartner']) expect(plain).not.toContain(label);
    expect(plain).toContain('Weihnachtsfeier 2026');
    expect(plain).toContain('Getränke Muster');
    expect(plain).not.toContain('Tel.');
  });

  it('shows a lone phone number or lone contact name without a dangling comma', () => {
    const plain = text(render({ ...realistic, contactPhone: null }, 'de'));
    expect(plain).toContain('Max Mustermann');
    expect(plain).not.toContain('Max Mustermann,');
  });

  it('marks a draft instead of printing an order number', () => {
    const draft = { ...realistic, orderNumber: null, orderDate: null };
    const de = text(render(draft, 'de'));
    expect(de).toContain('Entwurf');
    expect(de).not.toContain('Bestellnr.');
    expect(de).not.toContain('Bestelldatum');
    expect(text(render(draft, 'en'))).toContain('Draft');
    expect(text(render(realistic, 'de'))).not.toContain('Entwurf');
  });

  it('escapes user text everywhere', () => {
    const evil = '<script>alert("x")</script> & <img src=x onerror=1>';
    const model: OrderPdfModel = {
      ...realistic,
      club: { ...realistic.club, name: evil, legalName: evil },
      orderer: { name: evil, phone: evil, email: evil },
      supplier: { name: evil, contactPerson: evil, phone: evil },
      event: { name: evil, year: 2026 },
      location: evil,
      invoiceRecipient: evil,
      contactName: evil,
      notes: evil,
      orderNumber: evil,
      lines: [line(evil, 0, 0, evil, 500, 20, 1, evil)],
    };
    const html = render(model, 'de', 'logo.png');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x onerror=1&gt;');
    expect(escapeHtml(`'"&<>`)).toBe('&#39;&quot;&amp;&lt;&gt;');
  });

  it('references the logo by bare file name, or prints none', () => {
    expect(render(realistic, 'de', 'logo.png')).toContain('<img src="logo.png" alt="">');
    expect(render(realistic, 'de')).not.toContain('<img');
  });

  it('lists only the lines handed in, sorted by category, variety and article name', () => {
    const lines = [
      line('Wein', 5, 1, 'Zweitwein', 1000, 1, 1),
      line('Bier', 0, 1, 'Pils B', 330, 20, 1),
      line('Bier', 0, 0, 'Export Z', 500, 20, 1),
      line('Bier', 0, 1, 'Pils A', 330, 20, 1),
      line('Wein', 5, 0, 'Erstwein', 1000, 1, 1),
    ];
    expect(sortLines(lines, 'de').map((l) => l.articleName)).toEqual(['Export Z', 'Pils A', 'Pils B', 'Erstwein', 'Zweitwein']);
    const html = render({ ...base, lines }, 'de');
    const order = ['Export Z', 'Pils A', 'Pils B', 'Erstwein', 'Zweitwein'].map((name) => html.indexOf(name));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i > 0)).toBe(true);
  });

  it('names each category once per group', () => {
    const html = render(realistic, 'de');
    expect(html.match(/>Bier</g)).toHaveLength(1);
    expect(html.match(/>Wein</g)).toHaveLength(1);
  });

  it('uses the article label when set, else the generated package label', () => {
    const custom = { ...line('Bier', 0, 0, 'Spezial', 500, 20, 1), packageLabel: '20er Kasten 0,5 l' };
    const html = render({ ...base, lines: [custom, line('Bier', 0, 1, 'Pils', 330, 20, 1)] }, 'de');
    expect(html).toContain('20er Kasten 0,5 l');
    expect(html).toContain('20 × 0,33 l');
    expect(render({ ...base, lines: [line('Bier', 0, 1, 'Pils', 330, 20, 1)] }, 'en')).toContain('20 × 0.33 l');
  });

  it('counts bottles for single-bottle articles and uses plural forms', () => {
    const html = render({ ...base, lines: [line('Wein', 0, 0, 'Rot', 1000, 1, 1), line('Wein', 0, 1, 'Weiß', 1000, 1, 6), line('Bier', 1, 0, 'Export', 500, 20, 1)] }, 'de');
    expect(html).toContain('>1 Flasche<');
    expect(html).toContain('>6 Flaschen<');
    expect(html).toContain('>1 Kiste<');
  });

  it('totals crates and bottles separately', () => {
    const t = translator('de');
    expect(totalLabel(realisticLines, t)).toBe('22 Kisten · 13 Flaschen');
    expect(totalLabel([line('Bier', 0, 0, 'A', 500, 20, 4), line('Bier', 0, 1, 'B', 500, 20, 1)], t)).toBe('5 Kisten');
    expect(totalLabel([line('Wein', 0, 0, 'A', 1000, 1, 1)], t)).toBe('1 Flasche');
    expect(totalLabel([line('Wein', 0, 0, 'A', 1000, 1, 7)], translator('en'))).toBe('7 bottles');
    expect(text(render(realistic, 'de'))).toContain('23 Kisten · 13 Flaschen');
  });

  it('prints only the notes of the edition in the notes section', () => {
    const section = (locale: Locale) => text(/<section class="notes">[\s\S]*?<\/section>/.exec(render(realistic, locale))![0]).trim();
    expect(section('de')).toBe(`Hinweise ${realistic.notes}`);
    expect(section('en')).toBe(`Notes ${realistic.notes}`);
    expect(text(render(realistic, 'de'))).not.toContain('Ungeöffnete Kisten');
    expect(text(render(realistic, 'en'))).not.toMatch(/unopened crates/i);
  });

  it('leaves out the notes section, heading included, when the edition has no notes', () => {
    for (const [locale, heading] of [['de', 'Hinweise'], ['en', 'Notes']] as const) {
      const html = render({ ...realistic, notes: null }, locale);
      expect(html).not.toContain('class="notes"');
      expect(text(html)).not.toContain(heading);
    }
  });

  it('falls back to the club name in the footer when there is no legal name', () => {
    const html = render({ ...realistic, club: { ...realistic.club, legalName: null } }, 'de');
    expect(html).toMatch(/<footer>Musikverein Beispielstadt e\.V\.<\/footer>/);
  });

  it('tightens the layout as the order grows', () => {
    expect(densityClass(10, 0)).toBe('d1');
    expect(densityClass(16, 100)).toBe('d2');
    expect(densityClass(25, 0)).toBe('d3');
    expect(densityClass(25, 1000)).toBe('d5');
    expect(render(realistic, 'de')).toContain('class="page d2"');
    expect(render(stress, 'de')).toMatch(/class="page d[45]"/);
  });
});
