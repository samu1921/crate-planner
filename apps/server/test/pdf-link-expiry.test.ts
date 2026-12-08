import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/auth/context.js';
import { renderedDocuments } from '../src/db/schema.js';
import { renderOrderPdf, storeDocumentLink } from '../src/pdf/render.js';
import { seedEdition, startFakeGotenberg } from './pdf-helpers.js';
import { adminSession, client, closeTestDatabase, databaseAvailable, setupTestApp, type TestApp } from './setup.js';

// The purge is replaced by a no-op: the lookup alone has to refuse an expired link.
vi.mock('../src/pdf/render.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/pdf/render.js')>()), purgeExpiredDocuments: vi.fn(async () => 0) }));

describe.skipIf(!databaseAvailable)('expired document links without a purge', () => {
  let app: TestApp;
  let fake: Awaited<ReturnType<typeof startFakeGotenberg>>;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  let clubId: string;

  beforeAll(async () => {
    fake = await startFakeGotenberg();
    ({ app, db, club: { id: clubId } } = await setupTestApp({ gotenbergUrl: fake.url, publicUrl: 'https://orders.example' }));
  });
  afterAll(async () => {
    await app.close();
    await fake.close().catch(() => {});
    await closeTestDatabase();
  });

  it('answers 404 linkExpired for an expired link that is still in the table, and 200 for a valid one', async () => {
    const admin = await adminSession(db);
    const actor: Actor = { userId: admin.user.id, clubId, role: 'admin', locale: 'de', channel: 'mcp', clientId: 'claude' };
    const { edition } = await seedEdition(db, clubId);
    const rendered = await renderOrderPdf({ db, gotenbergUrl: fake.url }, actor, edition.id, 'de');
    const link = await storeDocumentLink({ db, publicUrl: 'https://orders.example' }, actor, edition.id, 'de', rendered, 60);
    const token = link.url.split('/').pop()!;

    expect((await client(app)('GET', `/api/documents/${token}`)).statusCode).toBe(200);

    await db.update(renderedDocuments).set({ expiresAt: new Date(Date.now() - 1000) });
    const response = await client(app)('GET', `/api/documents/${token}`);
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe('linkExpired');
    expect(await db.select().from(renderedDocuments)).toHaveLength(1);
  });
});
