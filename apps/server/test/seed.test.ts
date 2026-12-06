/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { articles, categories, clubs, editions, events, orderLines, suppliers, varieties } from '../src/db/schema.js';
import { seedFile, type SeedFile } from '../src/seed/format.js';
import { formatSummary, importSeed, SeedError } from '../src/seed/import.js';
import { closeTestDatabase, databaseAvailable, otherClub, setupTestApp, TEST_DATABASE_URL } from './setup.js';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const examplePath = path.resolve(serverRoot, '../../data/seed.example.json');
const rawExample = JSON.parse(readFileSync(examplePath, 'utf8')) as unknown;
const loadExample = (): SeedFile => structuredClone(seedFile.parse(rawExample));

describe('data/seed.example.json', () => {
  it('is valid and anonymised', () => {
    const file = loadExample();
    expect(file.club.name).toBe('Musikverein Beispielstadt e.V.');
    expect(file.editions.map((e) => `${e.event} ${e.year}`)).toEqual(['Weihnachtsfeier 2024', 'Weihnachtsfeier 2025', 'Herbstkonzert 2026']);
  });

  it('has invoice totals that equal the sum of their lines', () => {
    for (const edition of loadExample().editions) {
      if (!edition.invoice) continue;
      const cents = edition.invoice.lines.reduce((sum, l) => sum + Math.round(l.lineTotal * 100), 0);
      expect(cents, `${edition.event} ${edition.year}`).toBe(Math.round(edition.invoice.total * 100));
      for (const l of edition.invoice.lines) expect(Math.round(l.quantity * l.unitPrice * 100), l.description).toBe(Math.round(l.lineTotal * 100));
    }
  });
});

describe.skipIf(!databaseAvailable)('seed import', () => {
  let setup: Awaited<ReturnType<typeof setupTestApp>>;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];

  beforeAll(async () => {
    setup = await setupTestApp();
    db = setup.db;
  });
  /** Removes all master data of every club (editions and events first: they reference the rest) */
  const clearMasterData = async () => {
    await db.delete(editions);
    await db.delete(events);
    await db.delete(articles);
    await db.delete(varieties);
    await db.delete(categories);
    await db.delete(suppliers);
  };
  beforeEach(clearMasterData);
  afterAll(async () => {
    await setup.app.close();
    await closeTestDatabase();
  });

  const editionOf = async (event: string, year: number) => {
    const [row] = await db
      .select({ edition: editions })
      .from(editions)
      .innerJoin(events, eq(events.id, editions.eventId))
      .where(and(eq(events.name, event), eq(editions.year, year)));
    return row!.edition;
  };
  const linesOf = async (editionId: string) =>
    db
      .select({ packages: orderLines.orderedPackages, origin: orderLines.origin, no: articles.supplierArticleNo, name: articles.name })
      .from(orderLines)
      .innerJoin(articles, eq(articles.id, orderLines.articleId))
      .where(eq(orderLines.editionId, editionId));

  it('imports the example file into the existing club', async () => {
    const summary = await importSeed(db, loadExample());
    expect(summary).toEqual({
      club: 'updated',
      suppliers: { created: 1, updated: 0, unchanged: 0 },
      categories: { created: 7, updated: 0, unchanged: 0 },
      varieties: { created: 14, updated: 0, unchanged: 0 },
      articles: { created: 22, updated: 0, unchanged: 0 },
      events: { created: 2, updated: 0, unchanged: 0 },
      editions: { created: 3, updated: 0, unchanged: 0 },
      orderLines: { created: 40, updated: 0, unchanged: 0 },
      invoices: { created: 2, updated: 0, unchanged: 0 },
    });
    const [club] = await db.select().from(clubs);
    expect(club).toMatchObject({ id: setup.club.id, name: 'Musikverein Beispielstadt e.V.', orderNumberPrefix: 'AB' });
  });

  it('is idempotent: a second run reports no changes', async () => {
    await importSeed(db, loadExample());
    const second = await importSeed(db, loadExample());
    expect(second.club).toBe('unchanged');
    for (const key of ['suppliers', 'categories', 'varieties', 'articles', 'events', 'editions', 'orderLines', 'invoices'] as const) {
      expect(second[key], key).toMatchObject({ created: 0, updated: 0 });
    }
    expect(second.orderLines.unchanged).toBe(40);
    expect(formatSummary(second)).toContain('editions    created 0, updated 0, unchanged 3');
  });

  it('creates the editions with their statuses, handover and order lines', async () => {
    await importSeed(db, loadExample());
    const [e24, e25, e26] = [await editionOf('Weihnachtsfeier', 2024), await editionOf('Weihnachtsfeier', 2025), await editionOf('Herbstkonzert', 2026)];

    expect(e24).toMatchObject({ status: 'settled', handover: 'pickup', orderAssumed: false, headcount: null, version: 2 });
    expect(e25).toMatchObject({ status: 'settled', handover: 'pickup', orderAssumed: true });
    expect(e26).toMatchObject({ status: 'delivered', orderNumber: 'AB-20261101', orderDate: '2026-11-01', eventDate: '2026-11-14', handover: 'delivery' });

    expect(await linesOf(e24.id)).toHaveLength(13);
    const l25 = await linesOf(e25.id);
    expect(l25).toHaveLength(13);
    expect(new Set(l25.map((l) => l.origin))).toEqual(new Set(['assumed']));
    expect(l25.find((l) => l.no === '745')?.packages).toBe(1);

    const l26 = await linesOf(e26.id);
    expect(l26).toHaveLength(14);
    expect(l26.find((l) => l.name === 'Coca-Cola Zero 0,33')?.packages).toBe(2);
    expect(l26.find((l) => l.name === 'Orangensaft 1,0 l')?.packages).toBe(1);
    // "1 / 2 / 1" cartons of six: 6 / 12 / 6 bottles of the bottle articles
    expect(l26.filter((l) => ['10126', '10111', '10116'].includes(l.no!)).map((l) => l.packages).sort((a, b) => a - b)).toEqual([6, 6, 12]);
  });

  it('converts handover and return times with the club time zone', async () => {
    await importSeed(db, loadExample());
    const e26 = await editionOf('Herbstkonzert', 2026);
    // 2026-11-13 17:00 in Berlin is CET (UTC+1)
    expect(e26.handoverAt?.toISOString()).toBe('2026-11-13T16:00:00.000Z');
    expect(e26.returnAt?.toISOString()).toBe('2026-11-15T09:00:00.000Z');
  });

  it('wires references by name: variety category, event reference and default supplier', async () => {
    await importSeed(db, loadExample());
    const [koncert] = await db.select().from(events).where(eq(events.name, 'Herbstkonzert'));
    const [feier] = await db.select().from(events).where(eq(events.name, 'Weihnachtsfeier'));
    const [supplier] = await db.select().from(suppliers);
    expect(koncert).toMatchObject({ referenceEventId: feier!.id, defaultSupplierId: supplier!.id, defaultHandover: 'delivery' });
    expect(feier).toMatchObject({ defaultHandover: 'pickup', referenceEventId: null });
    const [export_] = await db.select({ category: categories.name }).from(varieties).innerJoin(categories, eq(categories.id, varieties.categoryId)).where(eq(varieties.name, 'Export'));
    expect(export_!.category).toBe('Bier');
  });

  it('updates what changed in the file, leaves the rest, and bumps the edition version', async () => {
    await importSeed(db, loadExample());
    const changed = loadExample();
    changed.editions[2]!.status = 'settled';
    changed.editions[2]!.lines[0]!.packages = 14;
    changed.articles[0]!.packageLabel = '20 Flaschen';
    const summary = await importSeed(db, changed);
    expect(summary.editions).toEqual({ created: 0, updated: 1, unchanged: 2 });
    expect(summary.orderLines).toEqual({ created: 0, updated: 1, unchanged: 39 });
    expect(summary.articles).toEqual({ created: 0, updated: 1, unchanged: 21 });
    expect((await editionOf('Herbstkonzert', 2026)).version).toBe(2);
  });

  it('keeps values that are not in the file when they were edited in the app', async () => {
    await importSeed(db, loadExample());
    await db.update(editions).set({ headcount: 80, notes: 'edited in the app' }).where(eq(editions.year, 2026));
    const second = await importSeed(db, loadExample());
    expect(second.editions.updated).toBe(0);
    expect(await editionOf('Herbstkonzert', 2026)).toMatchObject({ headcount: 80, notes: 'edited in the app' });
  });

  it('rolls back everything when a reference is unknown', async () => {
    const broken = loadExample();
    broken.editions[2]!.lines[0]!.article = 'does-not-exist';
    await expect(importSeed(db, broken)).rejects.toThrow(SeedError);
    await expect(importSeed(db, broken)).rejects.toThrow(/editions\[2\] "Herbstkonzert 2026" lines\[0\]: unknown article "does-not-exist"/);
    expect(await db.select().from(suppliers)).toHaveLength(0);
    expect(await db.select().from(editions)).toHaveLength(0);
  });

  it('rejects duplicates and unknown categories with a readable message', async () => {
    const duplicate = loadExample();
    duplicate.categories.push({ ...duplicate.categories[0]! });
    await expect(importSeed(db, duplicate)).rejects.toThrow(/Duplicate categories.*Bier/);
    const unknown = loadExample();
    unknown.varieties[0]!.category = 'Nope';
    await expect(importSeed(db, unknown)).rejects.toThrow(/varieties\[0\] "Export": unknown category "Nope"/);
  });

  it('requires --club when several clubs exist, and imports into the chosen one', async () => {
    const other = await otherClub(db);
    await expect(importSeed(db, loadExample())).rejects.toThrow(/more than one club/);
    await importSeed(db, loadExample(), { clubId: other.club.id });
    const [imported] = await db.select().from(suppliers);
    expect(imported!.clubId).toBe(other.club.id);
    await expect(importSeed(db, loadExample(), { clubId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/does not exist/);
    await clearMasterData();
    await db.delete(clubs).where(eq(clubs.id, other.club.id));
  });

  it('creates the club when the database has none', async () => {
    await db.delete(clubs);
    const summary = await importSeed(db, loadExample());
    expect(summary.club).toBe('created');
    expect(await db.select().from(clubs)).toHaveLength(1);
  });
});

describe.skipIf(!databaseAvailable)('seed CLI', { timeout: 60_000 }, () => {
  const tsx = path.resolve(serverRoot, '../../node_modules/.bin/tsx');
  const run = (args: string[], input?: string) =>
    spawnSync(tsx, ['src/seed/cli.ts', ...args], {
      cwd: serverRoot,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL! },
      input,
      encoding: 'utf8',
    });

  beforeAll(async () => {
    const { app } = await setupTestApp();
    await app.close();
    await closeTestDatabase();
  });

  it('imports a file and prints the summary; a second run reports no changes', () => {
    const first = run([examplePath]);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain('editions    created 3, updated 0, unchanged 0');
    expect(first.stdout).toContain('invoices    created 2, updated 0, unchanged 0');
    const second = run(['-'], readFileSync(examplePath, 'utf8'));
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toContain('editions    created 0, updated 0, unchanged 3');
    expect(second.stdout).toContain('orderLines  created 0, updated 0, unchanged 40');
    expect(second.stdout).toContain('invoices    created 0, updated 0, unchanged 2');
  });

  it('prints readable zod errors and exits non-zero on an invalid file', () => {
    const invalid = JSON.parse(JSON.stringify(rawExample)) as { editions: { status: string; year: number }[] };
    invalid.editions[0]!.status = 'finished';
    invalid.editions[1]!.year = 1999;
    const result = run(['-'], JSON.stringify(invalid));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('The seed file is invalid');
    expect(result.stderr).toContain('editions.0.status');
    expect(result.stderr).toContain('editions.1.year');
  });

  it('reports unreadable input and a missing argument', () => {
    expect(run(['-'], '{ not json').stderr).toContain('Cannot read seed file');
    const noArgs = run([]);
    expect(noArgs.status).toBe(2);
    expect(noArgs.stderr).toContain('Usage');
  });
});
