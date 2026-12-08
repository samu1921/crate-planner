import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const base = { DATABASE_URL: 'postgres://u:p@localhost/db' };

describe('loadConfig', () => {
  it('applies the documented defaults', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 3000,
      logLevel: 'info',
      publicUrl: 'http://localhost:3000',
      trustProxy: false,
      webDist: undefined,
      clubName: 'Mein Verein',
      clubShortName: 'Verein',
      sessionTtlHours: 720,
      gotenbergUrl: 'http://gotenberg:3000',
      pdfLinkTtlMinutes: 60,
      mcpAllowedOrigins: [],
    });
    expect(config.migrationsDir).toMatch(/apps[\\/]server[\\/]drizzle$/);
  });

  it('treats empty variables like unset ones (compose passes them that way)', () => {
    expect(loadConfig({ ...base, PORT: '', PUBLIC_URL: '', WEB_DIST: '', ADMIN_USERNAME: '', ADMIN_PASSWORD: '' })).toMatchObject({
      port: 3000,
      publicUrl: 'http://localhost:3000',
      webDist: undefined,
      adminUsername: undefined,
    });
  });

  it('makes WEB_DIST absolute, because the static file plugin requires it', () => {
    expect(loadConfig({ ...base, WEB_DIST: 'apps/web/dist' }).webDist).toBe(path.resolve('apps/web/dist'));
    expect(loadConfig({ ...base, WEB_DIST: '/srv/web' }).webDist).toBe('/srv/web');
  });

  it('strips trailing slashes from URLs', () => {
    const config = loadConfig({ ...base, PUBLIC_URL: 'https://getraenke.example.org//', GOTENBERG_URL: 'http://gotenberg:3000/' });
    expect(config.publicUrl).toBe('https://getraenke.example.org');
    expect(config.gotenbergUrl).toBe('http://gotenberg:3000');
  });

  it('parses booleans, numbers and origin lists', () => {
    const config = loadConfig({
      ...base,
      TRUST_PROXY: 'true',
      PORT: '8080',
      SESSION_TTL_HOURS: '12',
      MCP_ALLOWED_ORIGINS: 'https://a.example.org/, https://b.example.org',
    });
    expect(config).toMatchObject({ trustProxy: true, port: 8080, sessionTtlHours: 12, mcpAllowedOrigins: ['https://a.example.org', 'https://b.example.org'] });
  });

  it('reports every problem at once with the variable name', () => {
    let error: unknown;
    try {
      loadConfig({ PORT: 'abc', PUBLIC_URL: 'ftp://x', TRUST_PROXY: 'yes', LOG_LEVEL: 'loud', ADMIN_PASSWORD: 'long enough password', SESSION_TTL_HOURS: '0' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const { problems } = error as ConfigError;
    for (const name of ['DATABASE_URL', 'PORT', 'PUBLIC_URL', 'TRUST_PROXY', 'LOG_LEVEL', 'ADMIN_PASSWORD requires ADMIN_USERNAME', 'SESSION_TTL_HOURS']) {
      expect(problems.some((p) => p.includes(name)), name).toBe(true);
    }
  });

  it('accepts an admin username without a password but not a password without a username', () => {
    expect(loadConfig({ ...base, ADMIN_USERNAME: 'admin' })).toMatchObject({ adminUsername: 'admin', adminPassword: undefined });
    expect(() => loadConfig({ ...base, ADMIN_PASSWORD: 'long enough password' })).toThrow(/requires ADMIN_USERNAME/);
  });

  it('rejects a short admin password', () => {
    expect(() => loadConfig({ ...base, ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'short' })).toThrow(/at least 12/);
  });
});
