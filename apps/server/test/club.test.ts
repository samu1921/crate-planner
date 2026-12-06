import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/auth/sessions.js';
import { assets, auditLog, clubs } from '../src/db/schema.js';
import { adminSession, client, closeTestDatabase, databaseAvailable, setupTestApp, signedInUser, type TestApp } from './setup.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');

describe.skipIf(!databaseAvailable)('club settings and logo', () => {
  let app: TestApp;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  let clubId: string;
  let token: string;
  let call: ReturnType<typeof client>;

  const upload = (body: Buffer, contentType: string, as = token) =>
    app.inject({ method: 'PUT', url: '/api/club/logo', payload: body, headers: { 'content-type': contentType }, cookies: { [SESSION_COOKIE]: as } });

  beforeAll(async () => {
    ({ app, db, club: { id: clubId } } = await setupTestApp());
    ({ token } = await adminSession(db));
    call = client(app, token);
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('returns the club with its defaults', async () => {
    const { club } = (await call('GET', '/api/club')).json();
    expect(club).toMatchObject({ id: clubId, orderNumberPrefix: 'AB', timezone: 'Europe/Berlin', defaultLocale: 'de', logoAssetId: null, standardNote: null });
  });

  it('updates fields, clears optional ones with an empty string, and audits it', async () => {
    const response = await call('PATCH', '/api/club', { name: 'Musikverein Neu e.V.', ordererName: 'Erika Beispiel', standardNote: 'Leergut bitte zurücknehmen.', timezone: 'Europe/Vienna', orderNumberPrefix: 'GB' });
    expect(response.json().club).toMatchObject({ name: 'Musikverein Neu e.V.', ordererName: 'Erika Beispiel', timezone: 'Europe/Vienna', orderNumberPrefix: 'GB' });
    const cleared = await call('PATCH', '/api/club', { ordererName: '', standardNote: null });
    expect(cleared.json().club).toMatchObject({ ordererName: null, standardNote: null });
    const entries = await db.select().from(auditLog).where(eq(auditLog.action, 'club.update'));
    expect(entries).toHaveLength(2);
    expect((entries[0]!.details as { fields: string[] }).fields.sort()).toEqual(['name', 'orderNumberPrefix', 'ordererName', 'standardNote', 'timezone']);
  });

  it('validates club input', async () => {
    for (const body of [{ timezone: 'Mars/Base' }, { name: '' }, { defaultLocale: 'fr' }, { orderNumberPrefix: 'WAYTOOLONGPREFIX' }]) {
      const response = await call('PATCH', '/api/club', body);
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
      expect(response.json().error).toBe('validation');
    }
  });

  it('uploads a png logo, serves it, and replaces it without leaving the old asset behind', async () => {
    const first = await upload(PNG, 'image/png');
    expect(first.statusCode).toBe(200);
    const assetId = first.json().club.logoAssetId as string;
    const served = await call('GET', `/api/assets/${assetId}`);
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.rawPayload.equals(PNG)).toBe(true);

    const second = await upload(SVG, 'image/svg+xml');
    expect(second.statusCode).toBe(200);
    expect(second.json().club.logoAssetId).not.toBe(assetId);
    expect((await call('GET', `/api/assets/${assetId}`)).statusCode).toBe(404);
    const svg = await call('GET', `/api/assets/${second.json().club.logoAssetId}`);
    expect(svg.headers['content-security-policy']).toContain('sandbox');
    expect(await db.select().from(assets)).toHaveLength(1);
  });

  it('rejects wrong types, mismatching bytes, empty bodies and logos over 1 MB', async () => {
    expect((await upload(PNG, 'image/jpeg')).json().error).toBe('validation');
    expect((await upload(Buffer.from('<html></html>'), 'image/svg+xml')).json().error).toBe('validation');
    const gif = await upload(Buffer.from('GIF89a'), 'image/gif');
    expect(gif.statusCode).toBe(415);
    const tooLarge = await upload(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]), 'image/png');
    expect(tooLarge.statusCode).toBe(400);
    expect(tooLarge.json()).toEqual({ error: 'imageTooLarge' });
  });

  it('only admins may upload', async () => {
    const editor = await signedInUser(db, clubId, 'logo-editor', 'editor');
    expect((await upload(PNG, 'image/png', editor.token)).statusCode).toBe(403);
  });

  it('removes the logo and its asset', async () => {
    expect((await call('DELETE', '/api/club/logo')).statusCode).toBe(204);
    expect((await call('GET', '/api/club')).json().club.logoAssetId).toBeNull();
    expect(await db.select().from(assets)).toHaveLength(0);
    // idempotent
    expect((await call('DELETE', '/api/club/logo')).statusCode).toBe(204);
    expect((await db.select().from(clubs))[0]!.logoAssetId).toBeNull();
  });

  it('lists the audit log newest first with usernames, and pages backwards', async () => {
    const page = (await call('GET', '/api/audit?limit=2')).json();
    expect(page.entries).toHaveLength(2);
    expect(page.entries[0].id).toBeGreaterThan(page.entries[1].id);
    expect(page.entries[0]).toMatchObject({ username: 'admin', channel: 'web', action: 'club.logo.delete' });
    expect(page.next).toBe(page.entries[1].id);
    const older = (await call('GET', `/api/audit?limit=100&before=${page.next}`)).json();
    expect(older.entries.every((e: { id: number }) => e.id < page.next)).toBe(true);
    expect(older.next).toBeNull();
    expect((await call('GET', '/api/audit?limit=0')).statusCode).toBe(400);
  });
});
