import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authorize, CALLBACK, tokenRequest } from './oauth-helpers.js';
import { closeTestDatabase, databaseAvailable, setupTestApp, type TestApp } from './setup.js';

let app: TestApp;

describe.skipIf(!databaseAvailable)('OAuth rate limits', () => {
  beforeAll(async () => {
    ({ app } = await setupTestApp());
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('limits dynamic client registration to 20 per hour and address', async () => {
    const register = (remoteAddress: string) =>
      app.inject({ method: 'POST', url: '/oauth/register', remoteAddress, payload: { redirect_uris: [CALLBACK] } });
    for (let i = 0; i < 20; i++) expect((await register('203.0.113.7')).statusCode).toBe(201);
    const limited = await register('203.0.113.7');
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error).toBe('tooManyRequests');
    expect((await register('203.0.113.8')).statusCode).toBe(201);
  });

  it('limits the token endpoint per address', async () => {
    const attempt = () => tokenRequest(app, { grant_type: 'authorization_code', client_id: 'ghost' });
    let last = 0;
    for (let i = 0; i < 125 && last !== 429; i++) last = (await attempt()).statusCode;
    expect(last).toBe(429);
  });

  it('limits the authorize endpoint to 60 requests per minute and address', async () => {
    const attempt = () => authorize(app, { clientId: 'ghost' });
    for (let i = 0; i < 60; i++) expect((await attempt()).statusCode).not.toBe(429);
    expect((await attempt()).statusCode).toBe(429);
  });

  it('limits the revoke endpoint to 60 requests per minute and address', async () => {
    const attempt = () =>
      app.inject({
        method: 'POST',
        url: '/oauth/revoke',
        remoteAddress: '203.0.113.50',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ token: 'nothing', client_id: 'ghost' }).toString(),
      });
    for (let i = 0; i < 60; i++) expect((await attempt()).statusCode).not.toBe(429);
    expect((await attempt()).statusCode).toBe(429);
  });
});
