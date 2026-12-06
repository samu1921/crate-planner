import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminSession, client, closeTestDatabase, databaseAvailable, setupTestApp, type TestApp } from './setup.js';

describe.skipIf(!databaseAvailable)('health', () => {
  let app: TestApp;
  let stub: http.Server;
  let stubUrl: string;

  beforeAll(async () => {
    stub = http.createServer((req, res) => {
      res.writeHead(req.url === '/health' ? 200 : 404).end('{}');
    });
    await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
    stubUrl = `http://127.0.0.1:${(stub.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    stub.close();
    await app?.close();
    await closeTestDatabase();
  });

  it('reports pdf unavailable but stays 200 when Gotenberg is down', async () => {
    ({ app } = await setupTestApp());
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', db: 'ok', pdf: 'unavailable' });
    await app.close();
  });

  it('reports pdf ok when Gotenberg answers /health', async () => {
    ({ app } = await setupTestApp({ gotenbergUrl: stubUrl }));
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json()).toEqual({ status: 'ok', db: 'ok', pdf: 'ok' });
    await app.close();
  });

  it('answers 503 only when the database is down', async () => {
    ({ app } = await setupTestApp({ pingDb: async () => false, gotenbergUrl: stubUrl }));
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'degraded', db: 'unreachable', pdf: 'ok' });
  });
});

describe.skipIf(!databaseAvailable)('request guards and SPA', () => {
  let app: TestApp;
  let token: string;
  let webDist: string;

  beforeAll(async () => {
    webDist = mkdtempSync(path.join(tmpdir(), 'cp-web-'));
    writeFileSync(path.join(webDist, 'index.html'), '<!doctype html><title>spa</title>');
    mkdirSync(path.join(webDist, 'assets'));
    writeFileSync(path.join(webDist, 'assets', 'app.js'), 'console.log(1)');
    const setup = await setupTestApp({ webDist });
    app = setup.app;
    ({ token } = await adminSession(setup.db));
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
    rmSync(webDist, { recursive: true, force: true });
  });

  describe('JSON-only CSRF guard', () => {
    it('rejects state-changing API requests that are not JSON with 415 jsonRequired', async () => {
      for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
        const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: 'username=admin', headers: { 'content-type': contentType } });
        expect(response.statusCode, contentType).toBe(415);
        expect(response.json()).toEqual({ error: 'jsonRequired' });
      }
    });

    it('accepts JSON with a charset and body-less requests, and does not guard GETs', async () => {
      const json = await app.inject({ method: 'POST', url: '/api/auth/login', payload: '{"username":"x","password":"y"}', headers: { 'content-type': 'application/json; charset=utf-8' } });
      expect(json.statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/auth/logout' })).statusCode).toBe(204);
      expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'content-type': 'text/plain' } })).statusCode).toBe(200);
    });

    it('lets only the logo upload through with image content types', async () => {
      const png = await app.inject({ method: 'PUT', url: '/api/club/logo', payload: Buffer.from('nope'), headers: { 'content-type': 'image/png' }, cookies: { cp_session: token } });
      expect(png.statusCode).toBe(400); // passed the guard, failed the image check
      const other = await app.inject({ method: 'PATCH', url: '/api/club', payload: Buffer.from('x'), headers: { 'content-type': 'image/png' }, cookies: { cp_session: token } });
      expect(other.statusCode).toBe(415);
    });

    it('answers malformed JSON with validation', async () => {
      const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: '{nope', headers: { 'content-type': 'application/json' } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('validation');
    });
  });

  describe('unknown routes and SPA fallback', () => {
    it('answers unknown /api paths with JSON 404 notFound', async () => {
      for (const url of ['/api/nope', '/api', '/api/users/x/y']) {
        const response = await client(app)('GET', url);
        expect(response.statusCode, url).toBe(404);
        expect(response.json()).toEqual({ error: 'notFound' });
      }
    });

    it('serves index.html for client-side routes and static files as they are', async () => {
      for (const url of ['/', '/login', '/editions/123', '/connect/abc?x=1']) {
        const response = await client(app)('GET', url);
        expect(response.statusCode, url).toBe(200);
        expect(response.body).toContain('<title>spa</title>');
      }
      expect((await client(app)('GET', '/assets/app.js')).body).toBe('console.log(1)');
    });

    it('forbids framing (consent page clickjacking) and sets baseline security headers', async () => {
      for (const url of ['/connect/abc', '/api/auth/me']) {
        const response = await client(app)('GET', url);
        expect(response.headers['x-frame-options'], url).toBe('DENY');
        expect(response.headers['content-security-policy'], url).toContain("frame-ancestors 'none'");
        expect(response.headers['x-content-type-options'], url).toBe('nosniff');
      }
    });

    it('does not fall back to the SPA for the server-owned prefixes', async () => {
      for (const url of ['/oauth/unknown', '/.well-known/unknown', '/mcp/unknown']) {
        const response = await client(app)('GET', url);
        expect(response.statusCode, url).toBe(404);
        expect(response.json()).toEqual({ error: 'notFound' });
      }
    });

    it('does not fall back for non-GET requests', async () => {
      expect((await client(app)('DELETE', '/somewhere')).statusCode).toBe(404);
    });
  });
});

describe.skipIf(!databaseAvailable)('without a built SPA', () => {
  it('answers 404 notFound for everything unknown', async () => {
    const { app } = await setupTestApp();
    try {
      const response = await app.inject({ method: 'GET', url: '/login' });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: 'notFound' });
    } finally {
      await app.close();
      await closeTestDatabase();
    }
  });
});
