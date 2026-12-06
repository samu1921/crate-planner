/**
 * Shared anonymised fixture (Phase 2), derived from data/seed.example.json: the club's real drink quantities with
 * fake club/supplier names. Ids are readable strings instead of UUIDs (the domain never parses ids).
 *
 * `consumedUnits` is the ground truth per article for the settled Weihnachtsfeier editions, computed by hand from
 * the invoices (crates × units per package + single bottles). The forecast tests build their history from it;
 * the invoice tests assert that `aggregateConsumption` reproduces it from `invoice`.
 * READ-ONLY for Phase 2 workstreams: add your own fixtures in separate files.
 */
import type { ArticleInfo, CategoryInfo, EditionStatus, Id, InvoiceInput, VarietyInfo } from '../../src/types.js';

export const SUPPLIER_ID = 'sup-1';
export const WEIHNACHTSFEIER_ID = 'ev-weihnachtsfeier';
export const HERBSTKONZERT_ID = 'ev-herbstkonzert';

export const categories: CategoryInfo[] = [
  {
    "id": "cat-bier",
    "name": "Bier",
    "bufferPercent": 25
  },
  {
    "id": "cat-cola-mix",
    "name": "Cola & Mix",
    "bufferPercent": 25
  },
  {
    "id": "cat-limonade-schorle",
    "name": "Limonade & Schorle",
    "bufferPercent": 25
  },
  {
    "id": "cat-wasser-sprudelnd",
    "name": "Wasser sprudelnd",
    "bufferPercent": 25
  },
  {
    "id": "cat-wasser-still",
    "name": "Wasser still",
    "bufferPercent": 25
  },
  {
    "id": "cat-wein",
    "name": "Wein",
    "bufferPercent": 25
  },
  {
    "id": "cat-saft",
    "name": "Saft",
    "bufferPercent": 25
  }
];

export const varieties: VarietyInfo[] = [
  {
    "id": "var-export",
    "categoryId": "cat-bier",
    "name": "Export",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-pils",
    "categoryId": "cat-bier",
    "name": "Pils",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-cola",
    "categoryId": "cat-cola-mix",
    "name": "Cola",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-cola-zero",
    "categoryId": "cat-cola-mix",
    "name": "Cola Zero",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-cola-mix",
    "categoryId": "cat-cola-mix",
    "name": "Cola Mix",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-fanta",
    "categoryId": "cat-limonade-schorle",
    "name": "Fanta",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-apfelschorle",
    "categoryId": "cat-limonade-schorle",
    "name": "Apfelschorle",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-zitronenlimonade",
    "categoryId": "cat-limonade-schorle",
    "name": "Zitronenlimonade",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-mineralwasser",
    "categoryId": "cat-wasser-sprudelnd",
    "name": "Mineralwasser",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-stilles-wasser",
    "categoryId": "cat-wasser-still",
    "name": "Stilles Wasser",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-wein-rot",
    "categoryId": "cat-wein",
    "name": "Wein rot",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-wein-rose",
    "categoryId": "cat-wein",
    "name": "Wein rosé",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-wein-weiss",
    "categoryId": "cat-wein",
    "name": "Wein weiß",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  },
  {
    "id": "var-orangensaft",
    "categoryId": "cat-saft",
    "name": "Orangensaft",
    "substituteVarietyId": null,
    "substituteFactor": 1,
    "active": true
  }
];

export const articles: ArticleInfo[] = [
  {
    "id": "art-620",
    "supplierId": "sup-1",
    "varietyId": "var-export",
    "supplierArticleNo": "620",
    "name": "Wasseralfinger Spezial",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-536",
    "supplierId": "sup-1",
    "varietyId": "var-export",
    "supplierArticleNo": "536",
    "name": "Kaiser Export",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-1883",
    "supplierId": "sup-1",
    "varietyId": "var-pils",
    "supplierArticleNo": "1883",
    "name": "Kaiser Kellerpils",
    "volumeMl": 330,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-639",
    "supplierId": "sup-1",
    "varietyId": "var-pils",
    "supplierArticleNo": "639",
    "name": "Wasseralfinger Pils",
    "volumeMl": 330,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-538",
    "supplierId": "sup-1",
    "varietyId": "var-cola-mix",
    "supplierArticleNo": "538",
    "name": "Glorietta Cola Mix",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-732",
    "supplierId": "sup-1",
    "varietyId": "var-cola-mix",
    "supplierArticleNo": "732",
    "name": "Frucade Cola Mix",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-7020",
    "supplierId": "sup-1",
    "varietyId": "var-cola",
    "supplierArticleNo": "7020",
    "name": "Coca-Cola",
    "volumeMl": 330,
    "unitsPerPackage": 24,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-745",
    "supplierId": "sup-1",
    "varietyId": "var-cola-zero",
    "supplierArticleNo": "745",
    "name": "Coca-Cola Zero Zucker PET",
    "volumeMl": 500,
    "unitsPerPackage": 12,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-coca-cola-zero-0-33",
    "supplierId": "sup-1",
    "varietyId": "var-cola-zero",
    "supplierArticleNo": null,
    "name": "Coca-Cola Zero 0,33",
    "volumeMl": 330,
    "unitsPerPackage": 24,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-7022",
    "supplierId": "sup-1",
    "varietyId": "var-fanta",
    "supplierArticleNo": "7022",
    "name": "Fanta Orange",
    "volumeMl": 330,
    "unitsPerPackage": 24,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-540",
    "supplierId": "sup-1",
    "varietyId": "var-apfelschorle",
    "supplierArticleNo": "540",
    "name": "Glorietta Apfelschorle",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-68005",
    "supplierId": "sup-1",
    "varietyId": "var-apfelschorle",
    "supplierArticleNo": "68005",
    "name": "Eisvogel Apfelschorle Glas",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-67005",
    "supplierId": "sup-1",
    "varietyId": "var-zitronenlimonade",
    "supplierArticleNo": "67005",
    "name": "Eisvogel Zitronenlimonade Glas",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-33105",
    "supplierId": "sup-1",
    "varietyId": "var-mineralwasser",
    "supplierArticleNo": "33105",
    "name": "Wildbadquelle Classic",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-7605",
    "supplierId": "sup-1",
    "varietyId": "var-mineralwasser",
    "supplierArticleNo": "7605",
    "name": "Krumbach Classic PET",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-177",
    "supplierId": "sup-1",
    "varietyId": "var-stilles-wasser",
    "supplierArticleNo": "177",
    "name": "Naturparkquelle Naturelle PET",
    "volumeMl": 1000,
    "unitsPerPackage": 12,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-7405",
    "supplierId": "sup-1",
    "varietyId": "var-stilles-wasser",
    "supplierArticleNo": "7405",
    "name": "Krumbach Naturelle PET",
    "volumeMl": 500,
    "unitsPerPackage": 20,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-10126",
    "supplierId": "sup-1",
    "varietyId": "var-wein-rot",
    "supplierArticleNo": "10126",
    "name": "Willy Schwarzriesling Samtrot Nordheim",
    "volumeMl": 1000,
    "unitsPerPackage": 1,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-10116",
    "supplierId": "sup-1",
    "varietyId": "var-wein-rose",
    "supplierArticleNo": "10116",
    "name": "Willy Schwarzriesling Weißherbst Nordheim",
    "volumeMl": 1000,
    "unitsPerPackage": 1,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-1021",
    "supplierId": "sup-1",
    "varietyId": "var-wein-weiss",
    "supplierArticleNo": "1021",
    "name": "Stettener Heuchelberg Riesling (Gefako)",
    "volumeMl": 1000,
    "unitsPerPackage": 1,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-10111",
    "supplierId": "sup-1",
    "varietyId": "var-wein-weiss",
    "supplierArticleNo": "10111",
    "name": "Willy Riesling Nordheim Sonntagsberg",
    "volumeMl": 1000,
    "unitsPerPackage": 1,
    "packageLabel": null,
    "active": true
  },
  {
    "id": "art-orangensaft-1-0-l",
    "supplierId": "sup-1",
    "varietyId": "var-orangensaft",
    "supplierArticleNo": null,
    "name": "Orangensaft 1,0 l",
    "volumeMl": 1000,
    "unitsPerPackage": 6,
    "packageLabel": null,
    "active": true
  }
];

export interface FixtureEdition {
  editionId: Id;
  eventId: Id;
  year: number;
  eventDate: string | null;
  status: EditionStatus;
  headcount: number | null;
  orderAssumed: boolean;
  orderLines: { articleId: Id; orderedPackages: number }[];
  /** articleId → consumed bottles (settled editions only) */
  consumedUnits?: Record<Id, number>;
  invoice?: InvoiceInput;
}

export const editions: FixtureEdition[] = [
  {
    "editionId": "ed-weihnachtsfeier-2024",
    "eventId": "ev-weihnachtsfeier",
    "year": 2024,
    "eventDate": "2024-12-14",
    "status": "settled",
    "headcount": null,
    "orderAssumed": false,
    "orderLines": [
      {
        "articleId": "art-620",
        "orderedPackages": 6
      },
      {
        "articleId": "art-1883",
        "orderedPackages": 4
      },
      {
        "articleId": "art-540",
        "orderedPackages": 2
      },
      {
        "articleId": "art-538",
        "orderedPackages": 4
      },
      {
        "articleId": "art-67005",
        "orderedPackages": 1
      },
      {
        "articleId": "art-33105",
        "orderedPackages": 6
      },
      {
        "articleId": "art-177",
        "orderedPackages": 2
      },
      {
        "articleId": "art-7022",
        "orderedPackages": 2
      },
      {
        "articleId": "art-7020",
        "orderedPackages": 2
      },
      {
        "articleId": "art-745",
        "orderedPackages": 1
      },
      {
        "articleId": "art-10126",
        "orderedPackages": 6
      },
      {
        "articleId": "art-1021",
        "orderedPackages": 12
      },
      {
        "articleId": "art-10116",
        "orderedPackages": 6
      }
    ],
    "consumedUnits": {
      "art-620": 60,
      "art-1883": 20,
      "art-540": 20,
      "art-538": 40,
      "art-7022": 17,
      "art-7020": 12,
      "art-745": 1,
      "art-33105": 40,
      "art-177": 12,
      "art-10116": 2,
      "art-10126": 6,
      "art-1021": 2
    },
    "invoice": {
      "supplierId": "sup-1",
      "invoiceNo": "RE-2024-0815",
      "invoiceDate": "2024-12-16",
      "total": 194.24,
      "lines": [
        {
          "supplierArticleNo": "620",
          "description": "Wasseralfinger Spezial",
          "quantity": 3,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 15.79,
          "lineTotal": 47.37
        },
        {
          "supplierArticleNo": "1883",
          "description": "Kaiser Kellerpils",
          "quantity": 1,
          "packageHint": "20 x 0,33 l",
          "unitPrice": 18.49,
          "lineTotal": 18.49
        },
        {
          "supplierArticleNo": "540",
          "description": "Glorietta Apfelschorle",
          "quantity": 1,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 9.98,
          "lineTotal": 9.98
        },
        {
          "supplierArticleNo": "538",
          "description": "Glorietta Cola Mix",
          "quantity": 2,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 8.49,
          "lineTotal": 16.98
        },
        {
          "supplierArticleNo": "7022",
          "description": "Fanta Orange",
          "quantity": 17,
          "packageHint": "0,33 l",
          "unitPrice": 0.9,
          "lineTotal": 15.3
        },
        {
          "supplierArticleNo": "7020",
          "description": "Coca Cola",
          "quantity": 12,
          "packageHint": "0,33 l",
          "unitPrice": 0.9,
          "lineTotal": 10.8
        },
        {
          "supplierArticleNo": "745",
          "description": "Coca Cola Zero Zucker Pet",
          "quantity": 1,
          "packageHint": "0,50 l",
          "unitPrice": 1.25,
          "lineTotal": 1.25
        },
        {
          "supplierArticleNo": "33105",
          "description": "Wildbadquelle Classic",
          "quantity": 2,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 6.99,
          "lineTotal": 13.98
        },
        {
          "supplierArticleNo": "177",
          "description": "Naturparkquelle Naturelle Pet",
          "quantity": 1,
          "packageHint": "12 x 1,00 l",
          "unitPrice": 3.99,
          "lineTotal": 3.99
        },
        {
          "supplierArticleNo": "10116",
          "description": "Willy Schwarzriesl.Weißherbst Nordheim",
          "quantity": 2,
          "packageHint": "1,00 l",
          "unitPrice": 5.79,
          "lineTotal": 11.58
        },
        {
          "supplierArticleNo": "10126",
          "description": "Willy Schwarzriesl.Samtrot · Nordheim",
          "quantity": 6,
          "packageHint": "1,00 l",
          "unitPrice": 5.99,
          "lineTotal": 35.94
        },
        {
          "supplierArticleNo": "1021",
          "description": "Stettener Heuchelberg Riesling (Gefako)",
          "quantity": 2,
          "packageHint": "1,00 l",
          "unitPrice": 4.29,
          "lineTotal": 8.58
        }
      ]
    }
  },
  {
    "editionId": "ed-weihnachtsfeier-2025",
    "eventId": "ev-weihnachtsfeier",
    "year": 2025,
    "eventDate": "2025-12-13",
    "status": "settled",
    "headcount": null,
    "orderAssumed": true,
    "orderLines": [
      {
        "articleId": "art-536",
        "orderedPackages": 6
      },
      {
        "articleId": "art-639",
        "orderedPackages": 4
      },
      {
        "articleId": "art-68005",
        "orderedPackages": 2
      },
      {
        "articleId": "art-732",
        "orderedPackages": 4
      },
      {
        "articleId": "art-67005",
        "orderedPackages": 1
      },
      {
        "articleId": "art-7605",
        "orderedPackages": 6
      },
      {
        "articleId": "art-7405",
        "orderedPackages": 2
      },
      {
        "articleId": "art-7022",
        "orderedPackages": 2
      },
      {
        "articleId": "art-7020",
        "orderedPackages": 2
      },
      {
        "articleId": "art-745",
        "orderedPackages": 1
      },
      {
        "articleId": "art-10126",
        "orderedPackages": 6
      },
      {
        "articleId": "art-10111",
        "orderedPackages": 12
      },
      {
        "articleId": "art-10116",
        "orderedPackages": 6
      }
    ],
    "consumedUnits": {
      "art-10111": 3,
      "art-10116": 2,
      "art-10126": 3,
      "art-7605": 43,
      "art-7405": 21,
      "art-7022": 18,
      "art-7020": 24,
      "art-732": 40,
      "art-745": 12,
      "art-536": 57,
      "art-639": 22,
      "art-68005": 19,
      "art-67005": 4
    },
    "invoice": {
      "supplierId": "sup-1",
      "invoiceNo": "RE-2025-0742",
      "invoiceDate": "2025-12-15",
      "total": 232.38,
      "lines": [
        {
          "supplierArticleNo": "10111",
          "description": "Willy Riesling Nordheim Sonntagsberg",
          "quantity": 3,
          "packageHint": "1,00 l",
          "unitPrice": 5.69,
          "lineTotal": 17.07
        },
        {
          "supplierArticleNo": "10116",
          "description": "Willy Schwarzriesl.Weißherbst Nordheim",
          "quantity": 2,
          "packageHint": "1,00 l",
          "unitPrice": 5.79,
          "lineTotal": 11.58
        },
        {
          "supplierArticleNo": "10126",
          "description": "Willy Schwarzriesl.Samtrot · Nordheim",
          "quantity": 3,
          "packageHint": "1,00 l",
          "unitPrice": 5.99,
          "lineTotal": 17.97
        },
        {
          "supplierArticleNo": "7605",
          "description": "Krumbach Classic Pet",
          "quantity": 2,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 8.99,
          "lineTotal": 17.98
        },
        {
          "supplierArticleNo": "7605",
          "description": "Krumbach Classic Pet",
          "quantity": 3,
          "packageHint": "0,50 l",
          "unitPrice": 0.5,
          "lineTotal": 1.5
        },
        {
          "supplierArticleNo": "7405",
          "description": "Krumbach Naturelle Pet",
          "quantity": 1,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 8.99,
          "lineTotal": 8.99
        },
        {
          "supplierArticleNo": "7405",
          "description": "Krumbach Naturelle Pet",
          "quantity": 1,
          "packageHint": "0,50 l",
          "unitPrice": 0.5,
          "lineTotal": 0.5
        },
        {
          "supplierArticleNo": "7022",
          "description": "Fanta Orange",
          "quantity": 18,
          "packageHint": "0,33 l",
          "unitPrice": 0.9,
          "lineTotal": 16.2
        },
        {
          "supplierArticleNo": "7020",
          "description": "Coca Cola",
          "quantity": 1,
          "packageHint": "24 x 0,33 l",
          "unitPrice": 19.99,
          "lineTotal": 19.99
        },
        {
          "supplierArticleNo": "732",
          "description": "Frucade Cola Mix",
          "quantity": 2,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 10.99,
          "lineTotal": 21.98
        },
        {
          "supplierArticleNo": "745",
          "description": "Coca Cola Zero Zucker Pet",
          "quantity": 1,
          "packageHint": "12 x 0,50 l",
          "unitPrice": 13.99,
          "lineTotal": 13.99
        },
        {
          "supplierArticleNo": "536",
          "description": "Kaiser Export",
          "quantity": 2,
          "packageHint": "20 x 0,50 l",
          "unitPrice": 18.49,
          "lineTotal": 36.98
        },
        {
          "supplierArticleNo": "536",
          "description": "Kaiser Export",
          "quantity": 17,
          "packageHint": "0,50 l",
          "unitPrice": 1.0,
          "lineTotal": 17.0
        },
        {
          "supplierArticleNo": "639",
          "description": "Wasseralfinger Pils",
          "quantity": 22,
          "packageHint": "0,33 l",
          "unitPrice": 0.75,
          "lineTotal": 16.5
        },
        {
          "supplierArticleNo": "68005",
          "description": "Eisvogel Apfelschorle Glas",
          "quantity": 19,
          "packageHint": "0,50 l",
          "unitPrice": 0.65,
          "lineTotal": 12.35
        },
        {
          "supplierArticleNo": "67005",
          "description": "Eisvogel Zitronenlimonade Glas",
          "quantity": 4,
          "packageHint": "0,50 l",
          "unitPrice": 0.45,
          "lineTotal": 1.8
        }
      ]
    }
  },
  {
    "editionId": "ed-herbstkonzert-2026",
    "eventId": "ev-herbstkonzert",
    "year": 2026,
    "eventDate": "2026-11-14",
    "status": "delivered",
    "headcount": null,
    "orderAssumed": false,
    "orderLines": [
      {
        "articleId": "art-536",
        "orderedPackages": 12
      },
      {
        "articleId": "art-1883",
        "orderedPackages": 10
      },
      {
        "articleId": "art-68005",
        "orderedPackages": 3
      },
      {
        "articleId": "art-732",
        "orderedPackages": 6
      },
      {
        "articleId": "art-67005",
        "orderedPackages": 2
      },
      {
        "articleId": "art-7605",
        "orderedPackages": 8
      },
      {
        "articleId": "art-7405",
        "orderedPackages": 2
      },
      {
        "articleId": "art-7022",
        "orderedPackages": 2
      },
      {
        "articleId": "art-7020",
        "orderedPackages": 3
      },
      {
        "articleId": "art-coca-cola-zero-0-33",
        "orderedPackages": 2
      },
      {
        "articleId": "art-orangensaft-1-0-l",
        "orderedPackages": 1
      },
      {
        "articleId": "art-10126",
        "orderedPackages": 6
      },
      {
        "articleId": "art-10111",
        "orderedPackages": 12
      },
      {
        "articleId": "art-10116",
        "orderedPackages": 6
      }
    ]
  }
];

export const articleById = (id: Id): ArticleInfo => {
  const article = articles.find((a) => a.id === id);
  if (!article) throw new Error(`unknown article ${id}`);
  return article;
};
