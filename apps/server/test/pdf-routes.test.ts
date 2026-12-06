import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/auth/context.js';
import { auditLog, renderedDocuments, users } from '../src/db/schema.js';
import { ApiError } from '../src/errors.js';
import { purgeExpiredDocuments, renderOrderPdf, storeDocumentLink } from '../src/pdf/render.js';
import { line } from '../scripts/pdf-fixtures.js';
import { FAKE_PDF, seedEdition, setClubLogo, startFakeGotenberg } from './pdf-helpers.js';
import { adminSession, client, closeTestDatabase, databaseAvailable, NO_GOTENBERG, otherClub, setupTestApp, signedInUser, type TestApp } from './setup.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');

describe.skipIf(!databaseAvailable)('order PDF endpoints', () => {
  let app: TestApp;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  let clubId: string;
  let editionId: string;
  let fake: Awaited<ReturnType<typeof startFakeGotenberg>>;
  let admin: Awaited<ReturnType<typeof adminSession>>;
  let viewerCall: ReturnType<typeof client>;
  let actor: Actor;
  let other: Awaited<ReturnType<typeof otherClub>>;

  beforeAll(async () => {
    fake = await startFakeGotenberg();
    ({ app, db, club: { id: clubId } } = await setupTestApp({ gotenbergUrl: fake.url, publicUrl: 'https://orders.example' }));
    admin = await adminSession(db);
    const viewer = await signedInUser(db, clubId, 'viewer', 'viewer');
    viewerCall = client(app, viewer.token);
    other = await otherClub(db);
    actor = { userId: admin.user.id, clubId, role: 'admin', locale: 'de', channel: 'mcp', clientId: 'claude' };
    ({ edition: { id: editionId } } = await seedEdition(db, clubId, { extraLines: [{ line: line('Bier', 0, 9, 'Nicht bestellt', 500, 20, 0), orderedPackages: 0 }] }));
  });
  afterAll(async () => {
    await app.close();
    await fake.close().catch(() => {});
    await closeTestDatabase();
  });

  describe('GET /api/editions/:id/pdf', () => {
    it('sends the rendered PDF as an attachment to a viewer', async () => {
      fake.requests.length = 0;
      const response = await viewerCall('GET', `/api/editions/${editionId}/pdf`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('application/pdf');
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="Bestellung-Weihnachtsfeier-2026.pdf"; filename*=UTF-8''Bestellung-Weihnachtsfeier-2026.pdf`,
      );
      expect(response.rawPayload.equals(FAKE_PDF)).toBe(true);
    });

    it('posts a self-contained A4 page to Gotenberg', async () => {
      fake.requests.length = 0;
      await viewerCall('GET', `/api/editions/${editionId}/pdf`);
      expect(fake.requests).toHaveLength(1);
      const [request] = fake.requests;
      expect(request!.path).toBe('/forms/chromium/convert/html');
      expect(request!.fields).toMatchObject({ paperWidth: '210mm', paperHeight: '297mm', printBackground: 'true' });
      expect(request!.files.map((f) => f.name)).toEqual(['index.html']);
      const html = request!.files[0]!.bytes.toString('utf8');
      expect(html).toContain('Weihnachtsfeier 2026');
      expect(html).toContain('Kaiser Export');
      expect(html).not.toContain('Nicht bestellt');
      expect(html).toContain('AB-20261101');
    });

    it('attaches the club logo under a bare file name', async () => {
      await setClubLogo(db, clubId, 'image/png', PNG);
      fake.requests.length = 0;
      await viewerCall('GET', `/api/editions/${editionId}/pdf`);
      const [request] = fake.requests;
      expect(request!.files.map((f) => f.name)).toEqual(['index.html', 'logo.png']);
      expect(request!.files[1]!.bytes.equals(PNG)).toBe(true);
      expect(request!.files[0]!.bytes.toString('utf8')).toContain('<img src="logo.png"');
    });

    it('honours ?locale and defaults to the user\'s locale', async () => {
      const en = await viewerCall('GET', `/api/editions/${editionId}/pdf?locale=en`);
      expect(en.headers['content-disposition']).toContain('filename="Order-Weihnachtsfeier-2026.pdf"');
      expect(fake.requests.at(-1)!.files[0]!.bytes.toString('utf8')).toContain('<html lang="en">');

      const english = await signedInUser(db, clubId, 'english', 'viewer');
      await db.update(users).set({ locale: 'en' }).where(eq(users.id, english.user.id));
      const own = await client(app, english.token)('GET', `/api/editions/${editionId}/pdf`);
      expect(own.headers['content-disposition']).toContain('Order-Weihnachtsfeier-2026.pdf');
      const override = await client(app, english.token)('GET', `/api/editions/${editionId}/pdf?locale=de`);
      expect(override.headers['content-disposition']).toContain('Bestellung-Weihnachtsfeier-2026.pdf');
    });

    it('rejects an unknown locale', async () => {
      const response = await viewerCall('GET', `/api/editions/${editionId}/pdf?locale=fr`);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('validation');
    });

    it('requires a login', async () => {
      const response = await client(app)('GET', `/api/editions/${editionId}/pdf`);
      expect(response.statusCode).toBe(401);
      expect(response.json().error).toBe('notLoggedIn');
    });

    it('does not leak editions of other clubs', async () => {
      const response = await client(app, other.token)('GET', `/api/editions/${editionId}/pdf`);
      expect(response.statusCode).toBe(404);
      expect(response.json().error).toBe('notFound');
    });

    it('answers 404 for unknown and malformed ids', async () => {
      expect((await viewerCall('GET', '/api/editions/00000000-0000-4000-8000-000000000000/pdf')).statusCode).toBe(404);
      expect((await viewerCall('GET', '/api/editions/not-an-id/pdf')).statusCode).toBe(404);
    });

    it('answers 502 pdfRendererUnavailable when Gotenberg fails', async () => {
      fake.state.status = 500;
      const response = await viewerCall('GET', `/api/editions/${editionId}/pdf`);
      fake.state.status = 200;
      expect(response.statusCode).toBe(502);
      expect(response.json().error).toBe('pdfRendererUnavailable');
    });
  });

  describe('document links', () => {
    const store = async (ttlMinutes = 60) => {
      const rendered = await renderOrderPdf({ db, gotenbergUrl: fake.url }, actor, editionId, 'de');
      const link = await storeDocumentLink({ db, publicUrl: 'https://orders.example/' }, actor, editionId, 'de', rendered, ttlMinutes);
      return { rendered, ...link, token: link.url.split('/').pop()! };
    };

    it('serves a stored PDF without a login and keeps only the token hash', async () => {
      const { url, token, expiresAt, rendered } = await store();
      expect(url).toBe(`https://orders.example/api/documents/${token}`);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
      expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 60 * 60_000);

      const rows = await db.select().from(renderedDocuments).where(eq(renderedDocuments.editionId, editionId));
      expect(rows.some((row) => row.id === token)).toBe(false);
      expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.id))).toBe(true);

      const response = await client(app)('GET', `/api/documents/${token}`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('application/pdf');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-disposition']).toBe(`inline; filename="${rendered.filename}"; filename*=UTF-8''${rendered.filename}`);
      expect(response.rawPayload.equals(FAKE_PDF)).toBe(true);
    });

    it('writes an audit entry for the link, with the acting channel', async () => {
      const { token: _token } = await store();
      const entries = await db.select().from(auditLog).where(eq(auditLog.action, 'pdf.link'));
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.at(-1)).toMatchObject({ clubId, userId: admin.user.id, channel: 'mcp', clientId: 'claude', entityId: editionId });
    });

    it('answers 404 linkExpired once the link has expired, and purges it', async () => {
      const { token } = await store();
      await db.update(renderedDocuments).set({ expiresAt: new Date(Date.now() - 1000) });
      const response = await client(app)('GET', `/api/documents/${token}`);
      expect(response.statusCode).toBe(404);
      expect(response.json().error).toBe('linkExpired');
      expect(await db.select().from(renderedDocuments)).toHaveLength(0);
    });

    it('answers 404 linkExpired for unknown and malformed tokens', async () => {
      for (const token of ['A'.repeat(43), 'short', 'x'.repeat(90), '..%2F..']) {
        const response = await client(app)('GET', `/api/documents/${token}`);
        expect(response.statusCode).toBe(404);
        expect(response.json().error).toBe('linkExpired');
      }
    });

    it('purges only expired documents and reports the count', async () => {
      await db.delete(renderedDocuments);
      const live = await store();
      await store(1);
      await store(1);
      const later = new Date(Date.now() + 5 * 60_000);
      expect(await purgeExpiredDocuments(db, later)).toBe(2);
      expect(await purgeExpiredDocuments(db, later)).toBe(0);
      expect((await client(app)('GET', `/api/documents/${live.token}`)).statusCode).toBe(200);
    });

    it('does not render another club\'s edition for the actor', async () => {
      const stranger: Actor = { userId: other.user.id, clubId: other.club.id, role: 'admin', locale: 'de', channel: 'mcp' };
      await expect(renderOrderPdf({ db, gotenbergUrl: fake.url }, stranger, editionId, 'de')).rejects.toMatchObject({ status: 404, code: 'notFound' });
    });
  });

  it('maps an unreachable renderer to 502 pdfRendererUnavailable', async () => {
    await expect(renderOrderPdf({ db, gotenbergUrl: NO_GOTENBERG }, actor, editionId, 'de')).rejects.toSatisfy(
      (error) => error instanceof ApiError && error.status === 502 && error.code === 'pdfRendererUnavailable',
    );
    await fake.close();
    const response = await viewerCall('GET', `/api/editions/${editionId}/pdf`);
    expect(response.statusCode).toBe(502);
    expect(response.json().error).toBe('pdfRendererUnavailable');
  });
});
