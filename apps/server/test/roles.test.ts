import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, closeTestDatabase, databaseAvailable, setupTestApp, signedInUser, type TestApp } from './setup.js';

describe.skipIf(!databaseAvailable)('role matrix', () => {
  let app: TestApp;
  const tokens: Record<string, string> = {};
  let otherUserId: string;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    for (const role of ['viewer', 'editor', 'admin'] as const) tokens[role] = (await signedInUser(setup.db, setup.club.id, `${role}-user`, role)).token;
    otherUserId = (await signedInUser(setup.db, setup.club.id, 'target', 'viewer')).user.id;
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  // [method, url, body, lowest role that may call it]
  const endpoints: [string, string, unknown, 'viewer' | 'admin'][] = [
    ['GET', '/api/club', undefined, 'viewer'],
    ['PATCH', '/api/club', { shortName: 'Roles' }, 'admin'],
    ['GET', '/api/users', undefined, 'admin'],
    ['POST', '/api/users', { username: 'roles-new', password: 'a long enough password', role: 'viewer' }, 'admin'],
    ['GET', '/api/audit', undefined, 'admin'],
    ['DELETE', '/api/club/logo', undefined, 'admin'],
  ];

  for (const [method, url, body, lowest] of endpoints) {
    it(`${method} ${url} needs ${lowest}`, async () => {
      const call = (token?: string) => client(app, token)(method as 'GET', url, body);
      const anonymous = await call();
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.json()).toEqual({ error: 'notLoggedIn' });

      for (const role of ['viewer', 'editor', 'admin'] as const) {
        const allowed = lowest === 'viewer' || role === 'admin';
        const response = await call(tokens[role]);
        if (allowed) expect(response.statusCode, `${role}`).toBeLessThan(300);
        else {
          expect(response.statusCode, `${role}`).toBe(403);
          expect(response.json()).toEqual({ error: 'forbidden', details: { required: 'admin' } });
        }
      }
    });
  }

  it('lets everyone signed in read their own profile and set their locale', async () => {
    for (const role of ['viewer', 'editor', 'admin']) {
      expect((await client(app, tokens[role])('PATCH', '/api/auth/me', { locale: 'en' })).statusCode).toBe(200);
    }
  });

  it('guards user changes by id the same way', async () => {
    expect((await client(app, tokens.editor)('PATCH', `/api/users/${otherUserId}`, { role: 'editor' })).statusCode).toBe(403);
    expect((await client(app, tokens.editor)('DELETE', `/api/users/${otherUserId}`)).statusCode).toBe(403);
  });
});
