import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  databaseUrl: string;
  host: string;
  port: number;
  logLevel: string;
  /** External base URL without trailing slash: OAuth issuer, MCP resource `${publicUrl}/mcp`, PDF links */
  publicUrl: string;
  trustProxy: boolean;
  /** Directory of the built SPA; undefined = not served (development, where Vite runs) */
  webDist: string | undefined;
  migrationsDir: string;
  adminUsername: string | undefined;
  adminPassword: string | undefined;
  clubName: string;
  clubShortName: string;
  sessionTtlHours: number;
  /** Gotenberg base URL without trailing slash */
  gotenbergUrl: string;
  pdfLinkTtlMinutes: number;
  /** Extra allowed `Origin` values for /mcp */
  mcpAllowedOrigins: string[];
}

/** Thrown with every problem found, so one start-up attempt reveals all misconfigured variables. */
export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];
export const MIN_PASSWORD_LENGTH = 12;

/** `../drizzle` next to the entry file: `dist/index.js` in the image, `src/config.ts` in development. */
export const defaultMigrationsDir = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../drizzle');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  // Compose passes unset variables as empty strings, which must behave like unset ones.
  const get = (name: string): string | undefined => (env[name]?.trim() ? env[name]!.trim() : undefined);

  const integer = (name: string, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number => {
    const raw = get(name);
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < min || value > max) {
      problems.push(`${name} must be an integer between ${min} and ${max}, got "${raw}"`);
      return fallback;
    }
    return value;
  };

  const baseUrl = (name: string, fallback: string): string => {
    const raw = get(name) ?? fallback;
    try {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol) || url.search || url.hash) throw new Error('unsupported');
      return raw.replace(/\/+$/, '');
    } catch {
      problems.push(`${name} must be an http(s) URL without query or fragment, got "${raw}"`);
      return fallback;
    }
  };

  const databaseUrl = get('DATABASE_URL');
  if (!databaseUrl) problems.push('DATABASE_URL is required (see .env.example)');

  const logLevel = get('LOG_LEVEL') ?? 'info';
  if (!LOG_LEVELS.includes(logLevel)) problems.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, got "${logLevel}"`);

  const trustRaw = get('TRUST_PROXY') ?? 'false';
  if (trustRaw !== 'true' && trustRaw !== 'false') problems.push(`TRUST_PROXY must be "true" or "false", got "${trustRaw}"`);

  const adminUsername = get('ADMIN_USERNAME');
  const adminPassword = env.ADMIN_PASSWORD || undefined;
  // A username alone is fine (the account may exist already); a password without a username has no account to belong to
  if (adminPassword && !adminUsername) problems.push('ADMIN_PASSWORD requires ADMIN_USERNAME');
  if (adminPassword && adminPassword.length < MIN_PASSWORD_LENGTH) problems.push(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters long`);

  const mcpAllowedOrigins = (get('MCP_ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
      try {
        return new URL(origin).origin;
      } catch {
        problems.push(`MCP_ALLOWED_ORIGINS contains an invalid origin: "${origin}"`);
        return origin;
      }
    });

  const config: Config = {
    databaseUrl: databaseUrl ?? '',
    host: get('HOST') ?? '0.0.0.0',
    port: integer('PORT', 3000, 1, 65535),
    logLevel,
    publicUrl: baseUrl('PUBLIC_URL', 'http://localhost:3000'),
    trustProxy: trustRaw === 'true',
    // @fastify/static insists on an absolute path; relative values are taken relative to the working directory
    webDist: get('WEB_DIST') ? path.resolve(get('WEB_DIST')!) : undefined,
    migrationsDir: get('MIGRATIONS_DIR') ?? defaultMigrationsDir(),
    adminUsername,
    adminPassword,
    clubName: get('CLUB_NAME') ?? 'Mein Verein',
    clubShortName: get('CLUB_SHORT_NAME') ?? 'Verein',
    sessionTtlHours: integer('SESSION_TTL_HOURS', 720, 1),
    gotenbergUrl: baseUrl('GOTENBERG_URL', 'http://gotenberg:3000'),
    pdfLinkTtlMinutes: integer('PDF_LINK_TTL_MINUTES', 60, 1),
    mcpAllowedOrigins,
  };
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}
