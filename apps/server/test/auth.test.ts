import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/auth/sessions.js';
import { sessions, users } from '../src/db/schema.js';
import { ADMIN, adminSession, client, closeTestDatabase, databaseAvailable, setupTestApp, signedInUser, type TestApp } from './setup.js';

describe.skipIf(!databaseAvailable)('auth', () => {
  let app: TestApp;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  let clubId: string;

  beforeAll(async () => {
    ({ app, db, club: { id: clubId } } = await setupTestApp());
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  const login = (username: string, password: string) => client(app)('POST', '/api/auth/login', { username, password });

  it('logs in with a session cookie that is HttpOnly and SameSite=Lax, and stores only the token hash', async () => {
    const response = await login(ADMIN.username, ADMIN.password);
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ username: 'admin', role: 'admin', locale: 'de', club: { id: clubId, shortName: 'MV Beispielstadt' } });
    const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE)!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie.secure).toBeFalsy();
    const stored = await db.select().from(sessions);
    expect(stored.some((s) => s.id === cookie.value)).toBe(false);
    expect(stored.length).toBeGreaterThan(0);
  });

  it('rejects wrong credentials identically for unknown users and wrong passwords', async () => {
    const wrongPassword = await login(ADMIN.username, 'wrong password!!');
    const unknownUser = await login('nobody', 'wrong password!!');
    expect(wrongPassword.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual({ error: 'invalidCredentials' });
    expect(unknownUser.json()).toEqual({ error: 'invalidCredentials' });
  });

  it('answers /me with the user, or null without a session', async () => {
    expect((await client(app)('GET', '/api/auth/me')).json()).toEqual({ user: null });
    const { token } = await signedInUser(db, clubId, 'me-user', 'editor');
    const me = (await client(app, token)('GET', '/api/auth/me')).json();
    expect(me.user).toMatchObject({ username: 'me-user', role: 'editor', club: { id: clubId } });
  });

  it('logs out: the session is gone and the cookie cleared', async () => {
    const { token } = await signedInUser(db, clubId, 'leaving', 'viewer');
    const response = await client(app, token)('POST', '/api/auth/logout');
    expect(response.statusCode).toBe(204);
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)?.value).toBe('');
    expect((await client(app, token)('GET', '/api/auth/me')).json()).toEqual({ user: null });
  });

  it('changes the own locale and validates it', async () => {
    const { user, token } = await signedInUser(db, clubId, 'polyglot', 'viewer');
    const response = await client(app, token)('PATCH', '/api/auth/me', { locale: 'en' });
    expect(response.json().user.locale).toBe('en');
    expect((await db.select().from(users).where(eq(users.id, user.id)))[0]!.locale).toBe('en');
    const invalid = await client(app, token)('PATCH', '/api/auth/me', { locale: 'fr' });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toBe('validation');
    expect((await client(app)('PATCH', '/api/auth/me', { locale: 'en' })).statusCode).toBe(401);
  });

  it('changes the password, keeps the current session and signs out the others', async () => {
    const { user, token } = await signedInUser(db, clubId, 'changer', 'viewer');
    const { createSession } = await import('../src/auth/sessions.js');
    const other = await createSession(db, user.id, 24);

    const wrong = await client(app, token)('POST', '/api/auth/password', { current: 'not my password', next: 'a brand new password' });
    expect(wrong.statusCode).toBe(401);
    const short = await client(app, token)('POST', '/api/auth/password', { current: ADMIN.password, next: 'short' });
    expect(short.statusCode).toBe(400);

    const ok = await client(app, token)('POST', '/api/auth/password', { current: ADMIN.password, next: 'a brand new password' });
    expect(ok.statusCode).toBe(204);
    expect((await client(app, token)('GET', '/api/auth/me')).json().user).not.toBeNull();
    expect((await client(app, other.token)('GET', '/api/auth/me')).json().user).toBeNull();
    expect((await login('changer', ADMIN.password)).statusCode).toBe(401);
    expect((await login('changer', 'a brand new password')).statusCode).toBe(200);
  });
});

describe.skipIf(!databaseAvailable)('login rate limit', () => {
  let app: TestApp;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  beforeAll(async () => {
    ({ app, db } = await setupTestApp());
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('allows 10 attempts per window, then answers 429 tooManyRequests', async () => {
    const attempt = () => client(app)('POST', '/api/auth/login', { username: 'admin', password: 'wrong password!!' });
    for (let i = 0; i < 10; i++) expect((await attempt()).statusCode).toBe(401);
    const blocked = await attempt();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: 'tooManyRequests' });
  });

  it('limits password changes the same way: 10 wrong current passwords per window, then 429', async () => {
    const admin = await adminSession(db);
    const attempt = () => client(app, admin.token)('POST', '/api/auth/password', { current: 'not the password', next: 'another long password' });
    for (let i = 0; i < 10; i++) expect((await attempt()).statusCode).toBe(401);
    const blocked = await attempt();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: 'tooManyRequests' });
  });
});

describe.skipIf(!databaseAvailable)('session cookie behind https', () => {
  let app: TestApp;
  beforeAll(async () => {
    ({ app } = await setupTestApp({ publicUrl: 'https://orders.example' }));
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('is Secure when PUBLIC_URL is https, regardless of trustProxy', async () => {
    const response = await client(app)('POST', '/api/auth/login', { username: ADMIN.username, password: ADMIN.password });
    expect(response.statusCode).toBe(200);
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({ httpOnly: true, secure: true });
  });
});
