import type { OrderPdfModel, PdfLine } from '../src/pdf/model.js';

/** Anonymised example data shared by the PDF tests and the preview script. */

export const EXAMPLE_LOGO_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60" width="120" height="60">
  <rect x="1" y="1" width="118" height="58" rx="8" fill="#1f4e79"/>
  <path d="M30 42V18l24-5v24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linejoin="round"/>
  <circle cx="25" cy="42" r="6" fill="#fff"/><circle cx="49" cy="37" r="6" fill="#fff"/>
  <text x="66" y="38" font-family="Liberation Sans, Arial, sans-serif" font-size="16" font-weight="700" fill="#fff">MV</text>
</svg>`,
);

export const line = (
  categoryName: string,
  categorySortOrder: number,
  varietySortOrder: number,
  articleName: string,
  volumeMl: number,
  unitsPerPackage: number,
  packages: number,
  supplierArticleNo: string | null = null,
): PdfLine => ({ categoryName, categorySortOrder, varietySortOrder, articleName, supplierArticleNo, volumeMl, unitsPerPackage, packageLabel: null, packages });

export const base: OrderPdfModel = {
  club: { name: 'Musikverein Beispielstadt e.V.', legalName: 'Musikverein Beispielstadt e.V., Musterweg 1, 12345 Beispielstadt', timezone: 'Europe/Berlin', standardNote: null },
  orderer: { name: 'Erika Beispiel', phone: '0151 2345678', email: 'bestellung@mv-beispielstadt.example' },
  orderNumber: 'AB-20261101',
  orderDate: '2026-11-01',
  supplier: { name: 'Getränke Muster', contactPerson: 'Hans Muster', phone: '01234 567890' },
  event: { name: 'Weihnachtsfeier', year: 2026 },
  eventDate: '2026-12-12',
  handover: 'delivery',
  handoverAt: new Date('2026-12-11T15:00:00Z'),
  returnAt: new Date('2026-12-14T09:30:00Z'),
  location: 'Gemeindehalle Beispielstadt, Hauptstraße 5, 12345 Beispielstadt',
  invoiceRecipient: 'Musikverein Beispielstadt e.V., Kasse',
  contactName: 'Max Mustermann',
  contactPhone: '0170 1234567',
  notes: 'Bitte bis spätestens 17 Uhr anliefern. Zufahrt über den Hintereingang.',
  lines: [],
};

/** A Weihnachtsfeier-like order: 14 lines in six categories, crates plus single wine bottles. */
export const realisticLines: PdfLine[] = [
  line('Wein', 5, 2, 'Riesling Sonntagsberg', 1000, 1, 3, '10111'),
  line('Bier', 0, 0, 'Kaiser Export', 500, 20, 4, '536'),
  line('Bier', 0, 1, 'Kaiser Kellerpils', 330, 20, 2, '1883'),
  line('Cola & Mix', 1, 0, 'Coca-Cola', 330, 24, 2, '7020'),
  line('Cola & Mix', 1, 1, 'Coca-Cola Zero Zucker PET', 500, 12, 2, '745'),
  line('Cola & Mix', 1, 2, 'Glorietta Cola Mix', 500, 20, 3, '538'),
  line('Limonade & Schorle', 2, 0, 'Fanta Orange', 330, 24, 1, '7022'),
  line('Limonade & Schorle', 2, 1, 'Eisvogel Zitronenlimonade Glas', 500, 20, 1, '67005'),
  line('Limonade & Schorle', 2, 2, 'Glorietta Apfelschorle', 500, 20, 2, '540'),
  line('Wasser sprudelnd', 3, 0, 'Wildbadquelle Classic', 500, 20, 3, '33105'),
  line('Wasser still', 4, 0, 'Krumbach Naturelle PET', 500, 20, 2, '7405'),
  line('Wein', 5, 0, 'Schwarzriesling Samtrot', 1000, 1, 6, '10126'),
  line('Wein', 5, 1, 'Schwarzriesling Weißherbst', 1000, 1, 4, '10116'),
];

export const realistic: OrderPdfModel = { ...base, lines: [...realisticLines, line('Saft', 6, 0, 'Orangensaft', 1000, 6, 1)] };

const LONG_NOTES = [
  'Bitte beachten: Die Halle ist ab 14 Uhr geöffnet, der Hausmeister (Herr Beispiel, 0160 7654321) schließt auf. Die Getränke bitte direkt in den Lagerraum neben der Küche stellen, nicht in den Saal.',
  'Das Leergut aus dem Vorjahr (ca. 12 Kisten Bier, 6 Kisten Wasser) steht bereit und kann bei der Lieferung gleich mitgenommen werden. Pfandzettel liegen bei der Kasse.',
  'Falls einzelne Sorten nicht lieferbar sind, bitte telefonisch Rücksprache halten, bevor Ersatz geliefert wird. Bei Ersatz bitte gleichwertige Gebinde (gleiche Flaschengröße) wählen.',
  'Die Rechnung bitte nicht an die Halle, sondern an die Vereinskasse schicken. Skonto wird nach Absprache mit dem Kassier genutzt.',
  'Die Zufahrt ist für Fahrzeuge über 7,5 t gesperrt; bitte den Lieferwagen nehmen und über die Seitenstraße hinter der Kirche fahren. Parkmöglichkeiten sind vor dem Hintereingang vorhanden, bitte nicht auf dem Schulhof halten.',
].join('\n');

/** The worst case: 25 lines, a long location, notes close to the 2000 character limit. */
export const stress: OrderPdfModel = {
  ...base,
  location: 'Gemeindehalle Beispielstadt-Oberdorf, Hauptstraße 5 (Hintereingang über den Schulweg), 12345 Beispielstadt',
  notes: LONG_NOTES,
  lines: [
    ...realisticLines,
    line('Bier', 0, 2, 'Wasseralfinger Spezial', 500, 20, 1, '620'),
    line('Bier', 0, 3, 'Alkoholfreies Weizen', 500, 20, 1, '541'),
    line('Bier', 0, 4, 'Radler naturtrüb', 500, 20, 2, '542'),
    line('Cola & Mix', 1, 3, 'Frucade Cola Mix', 500, 20, 1, '732'),
    line('Limonade & Schorle', 2, 3, 'Eisvogel Apfelschorle Glas', 500, 20, 1, '68005'),
    line('Wasser sprudelnd', 3, 1, 'Krumbach Classic PET', 500, 20, 1, '7605'),
    line('Wasser still', 4, 1, 'Naturparkquelle Naturelle PET', 1000, 12, 1, '177'),
    line('Saft', 6, 0, 'Orangensaft', 1000, 6, 1),
    line('Saft', 6, 1, 'Apfelsaft naturtrüb', 1000, 6, 1),
    line('Saft', 6, 2, 'Traubensaft rot', 1000, 6, 1),
    line('Wein', 5, 3, 'Stettener Heuchelberg Riesling', 1000, 1, 2, '1021'),
    line('Wein', 5, 4, 'Trollinger halbtrocken', 1000, 1, 2),
  ],
};
