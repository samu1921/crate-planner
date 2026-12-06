import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assets } from '../src/db/schema.js';
import { adminSession, client, closeTestDatabase, databaseAvailable, otherClub, setupTestApp, type TestApp } from './setup.js';

describe.skipIf(!databaseAvailable)('club scoping', () => {
  let app: TestApp;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  let first: Awaited<ReturnType<typeof adminSession>>;
  let second: Awaited<ReturnType<typeof otherClub>>;

  beforeAll(async () => {
    ({ app, db } = await setupTestApp());
    first = await adminSession(db);
    second = await otherClub(db);
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('shows each admin only their own club and users', async () => {
    expect((await client(app, first.token)('GET', '/api/club')).json().club.shortName).toBe('MV Beispielstadt');
    expect((await client(app, second.token)('GET', '/api/club')).json().club.shortName).toBe('Other');
    expect(((await client(app, second.token)('GET', '/api/users')).json().users as { username: string }[]).map((u) => u.username)).toEqual(['other-admin']);
  });

  it("answers 404 notFound for another club's user, for edit and delete alike", async () => {
    const edit = await client(app, second.token)('PATCH', `/api/users/${first.user.id}`, { role: 'viewer' });
    expect(edit.statusCode).toBe(404);
    expect(edit.json()).toEqual({ error: 'notFound', details: { entity: 'user' } });
    expect((await client(app, second.token)('DELETE', `/api/users/${first.user.id}`)).statusCode).toBe(404);
  });

  it('keeps the last-admin rule per club', async () => {
    // The other club's only admin may not demote themselves although the first club has an admin
    const response = await client(app, second.token)('PATCH', `/api/users/${second.user.id}`, { role: 'viewer' });
    expect(response.json()).toEqual({ error: 'lastAdmin' });
  });

  it("does not serve another club's assets", async () => {
    const [asset] = await db.insert(assets).values({ clubId: first.user.clubId, contentType: 'image/png', data: Buffer.from('x') }).returning();
    expect((await client(app, first.token)('GET', `/api/assets/${asset!.id}`)).statusCode).toBe(200);
    expect((await client(app, second.token)('GET', `/api/assets/${asset!.id}`)).statusCode).toBe(404);
  });

  it("writes audit entries to the actor's club only", async () => {
    await client(app, first.token)('PATCH', '/api/club', { shortName: 'First' });
    const mine = (await client(app, first.token)('GET', '/api/audit')).json().entries as { action: string }[];
    const theirs = (await client(app, second.token)('GET', '/api/audit')).json().entries as unknown[];
    expect(mine.some((e) => e.action === 'club.update')).toBe(true);
    expect(theirs).toEqual([]);
  });
});
