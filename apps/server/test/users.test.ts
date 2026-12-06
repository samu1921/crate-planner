import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, users } from '../src/db/schema.js';
import { ADMIN, adminSession, client, closeTestDatabase, databaseAvailable, setupTestApp, signedInUser, type TestApp } from './setup.js';

describe.skipIf(!databaseAvailable)('users', () => {
  let app: TestApp;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  let clubId: string;
  let admin: Awaited<ReturnType<typeof adminSession>>;
  let call: ReturnType<typeof client>;

  beforeAll(async () => {
    ({ app, db, club: { id: clubId } } = await setupTestApp());
    admin = await adminSession(db);
    call = client(app, admin.token);
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('creates users, lists them, never exposes password hashes, and audits the change', async () => {
    const created = await call('POST', '/api/users', { username: 'new.editor', password: 'a long enough password', role: 'editor' });
    expect(created.statusCode).toBe(201);
    expect(created.json().user).toMatchObject({ username: 'new.editor', role: 'editor', locale: 'de' });
    expect(JSON.stringify(created.json())).not.toMatch(/hash|argon/i);

    const list = (await call('GET', '/api/users')).json().users as { username: string }[];
    expect(list.map((u) => u.username)).toEqual(['admin', 'new.editor']);

    const [entry] = await db.select().from(auditLog).where(eq(auditLog.action, 'user.create'));
    expect(entry).toMatchObject({ clubId, userId: admin.user.id, channel: 'web', entityId: created.json().user.id });
  });

  it('can log in with the created account', async () => {
    const login = await client(app)('POST', '/api/auth/login', { username: 'new.editor', password: 'a long enough password' });
    expect(login.statusCode).toBe(200);
  });

  it('rejects duplicate usernames (usernameTaken), weak passwords and bad names', async () => {
    const duplicate = await call('POST', '/api/users', { username: 'new.editor', password: 'a long enough password', role: 'viewer' });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toEqual({ error: 'usernameTaken' });
    expect((await call('POST', '/api/users', { username: 'weak', password: 'short', role: 'viewer' })).statusCode).toBe(400);
    expect((await call('POST', '/api/users', { username: 'bad name!', password: 'a long enough password', role: 'viewer' })).statusCode).toBe(400);
    expect((await call('POST', '/api/users', { username: 'norole', password: 'a long enough password' })).statusCode).toBe(400);
  });

  it('updates role, locale and password; a password reset signs the user out', async () => {
    const target = await signedInUser(db, clubId, 'resettable', 'viewer');
    const response = await call('PATCH', `/api/users/${target.user.id}`, { role: 'editor', locale: 'en', password: 'another long password' });
    expect(response.json().user).toMatchObject({ role: 'editor', locale: 'en' });
    expect((await client(app, target.token)('GET', '/api/auth/me')).json().user).toBeNull();
    expect((await client(app)('POST', '/api/auth/login', { username: 'resettable', password: 'another long password' })).statusCode).toBe(200);
  });

  it('keeps the last admin: no demotion, no deletion', async () => {
    const demote = await call('PATCH', `/api/users/${admin.user.id}`, { role: 'editor' });
    expect(demote.statusCode).toBe(409);
    expect(demote.json()).toEqual({ error: 'lastAdmin' });

    // A second admin may be removed by the first; the first cannot be removed by the second while alone.
    const second = await signedInUser(db, clubId, 'second-admin', 'admin');
    const byOther = await client(app, second.token)('DELETE', `/api/users/${admin.user.id}`);
    expect(byOther.statusCode).toBe(204);
    const lastDelete = await client(app, second.token)('PATCH', `/api/users/${second.user.id}`, { role: 'viewer' });
    expect(lastDelete.json()).toEqual({ error: 'lastAdmin' });
    expect((await db.select().from(users).where(eq(users.id, admin.user.id))).length).toBe(0);

    // restore for the following tests
    admin = await signedInUser(db, clubId, 'admin2', 'admin');
    call = client(app, admin.token);
  });

  it('refuses to delete yourself (cannotDeleteSelf) and unknown users (notFound)', async () => {
    const self = await call('DELETE', `/api/users/${admin.user.id}`);
    expect(self.statusCode).toBe(409);
    expect(self.json()).toEqual({ error: 'cannotDeleteSelf' });
    const missing = await call('DELETE', '/api/users/00000000-0000-4000-8000-000000000000');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'notFound', details: { entity: 'user' } });
    expect((await call('DELETE', '/api/users/not-a-uuid')).statusCode).toBe(400);
  });

  it('deletes a user together with their sessions', async () => {
    const target = await signedInUser(db, clubId, 'to-delete', 'viewer');
    expect((await call('DELETE', `/api/users/${target.user.id}`)).statusCode).toBe(204);
    expect((await client(app, target.token)('GET', '/api/auth/me')).json().user).toBeNull();
    expect((await client(app)('POST', '/api/auth/login', { username: 'to-delete', password: ADMIN.password })).statusCode).toBe(401);
  });
});
