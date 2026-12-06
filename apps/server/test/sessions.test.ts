import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSession, findSession, purgeExpiredSessions, SESSION_COOKIE } from '../src/auth/sessions.js';
import { sessions } from '../src/db/schema.js';
import { adminSession, client, closeTestDatabase, databaseAvailable, setupTestApp, type TestApp } from './setup.js';

const HOUR = 3600_000;

describe.skipIf(!databaseAvailable)('sessions', () => {
  let app: TestApp;
  let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
  let userId: string;

  beforeAll(async () => {
    ({ app, db } = await setupTestApp({ sessionTtlHours: 10 }));
    userId = (await adminSession(db)).user.id;
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('does not find an expired session, and finds a valid one', async () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const { token } = await createSession(db, userId, 1, now);
    expect(await findSession(db, token, 1, new Date(now.getTime() + 30 * 60_000))).not.toBeNull();
    expect(await findSession(db, token, 1, new Date(now.getTime() + 2 * HOUR))).toBeNull();
    expect(await findSession(db, 'not-a-token', 1, now)).toBeNull();
  });

  it('slides: using a session extends it by the full lifetime', async () => {
    const start = new Date('2026-12-01T10:00:00Z');
    const { token } = await createSession(db, userId, 10, start);
    const later = new Date(start.getTime() + 6 * HOUR);
    const found = await findSession(db, token, 10, later);
    expect(found?.refreshedUntil?.toISOString()).toBe('2026-12-02T02:00:00.000Z');
    // Still valid 12 hours after the first use although the original lifetime has ended
    expect(await findSession(db, token, 10, new Date(start.getTime() + 12 * HOUR))).not.toBeNull();
  });

  it('does not write on every request', async () => {
    const now = new Date();
    const { token } = await createSession(db, userId, 10, now);
    expect((await findSession(db, token, 10, new Date(now.getTime() + 5_000)))?.refreshedUntil).toBeNull();
  });

  it('renews the cookie when a request extends the session', async () => {
    // Created 6 hours ago with a 10 hour lifetime: 4 hours left, so the request slides it
    const { token } = await createSession(db, userId, 10, new Date(Date.now() - 6 * HOUR));
    const response = await client(app, token)('GET', '/api/auth/me');
    expect(response.json().user).not.toBeNull();
    const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE)!;
    expect(cookie.expires!.getTime()).toBeGreaterThan(Date.now() + 9 * HOUR);
  });

  it('treats a session that expired in the database as signed out and sets no cookie', async () => {
    const { token } = await createSession(db, userId, 10, new Date(Date.now() - 11 * HOUR));
    const response = await client(app, token)('GET', '/api/auth/me');
    expect(response.json()).toEqual({ user: null });
    expect(response.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
  });

  it('purges expired sessions', async () => {
    await createSession(db, userId, 1, new Date('2020-01-01T00:00:00Z'));
    await purgeExpiredSessions(db);
    expect((await db.select().from(sessions)).every((s) => s.expiresAt.getTime() > Date.now())).toBe(true);
  });
});
