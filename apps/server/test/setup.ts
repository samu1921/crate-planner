import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import type { Role } from '@crate-planner/domain';
import { buildApp, type AppDeps } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { createSession } from '../src/auth/sessions.js';
import { SESSION_COOKIE } from '../src/auth/sessions.js';
import { ensureAdmin, ensureClub } from '../src/bootstrap.js';
import { createDatabase, runMigrations, type Database, type Db } from '../src/db/client.js';
import { clubs, users } from '../src/db/schema.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const migrationsFolder = path.resolve(root, 'apps/server/drizzle');

export const ADMIN = { username: 'admin', password: 'correct horse battery staple' };
export const CLUB = { name: 'Musikverein Beispielstadt e.V.', shortName: 'MV Beispielstadt' };
/** Nothing listens here, so the PDF renderer counts as unavailable (and the health check answers fast) */
export const NO_GOTENBERG = 'http://127.0.0.1:1';

/** TEST_DATABASE_URL, or DATABASE_URL from the environment / repo .env with "_test" appended to the database name */
function testDatabaseUrl(): string | null {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envFile = path.join(root, '.env');
  if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
  if (!process.env.DATABASE_URL) return null;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `${url.pathname.replace(/^\//, '')}_test`;
  return url.toString();
}

async function ensureDatabase(url: string): Promise<boolean> {
  const name = new URL(url).pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString(), connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    const exists = await client.query('select 1 from pg_database where datname = $1', [name]);
    if (exists.rowCount === 0) await client.query(`create database "${name.replace(/"/g, '')}"`);
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

const url = testDatabaseUrl();
export const TEST_DATABASE_URL = url;
export const databaseAvailable = url !== null && (await ensureDatabase(url));
if (!databaseAvailable) {
  console.warn('[server tests] No PostgreSQL reachable: integration tests are skipped. Set TEST_DATABASE_URL or start `docker compose up -d db`.');
}

let database: Database | undefined;

/** Fresh contents for every test file: migrate once, truncate everything, then a club with an admin. */
export async function setupTestApp(overrides: Partial<AppDeps> = {}) {
  database ??= createDatabase(url!);
  await runMigrations(database, migrationsFolder);
  await database.db.execute(sql`truncate table clubs, oauth_clients restart identity cascade`);
  const { club } = await ensureClub(database.db, CLUB.name, CLUB.shortName);
  await ensureAdmin(database.db, club.id, ADMIN.username, ADMIN.password);
  const app = await buildApp({
    db: database.db,
    pingDb: () => database!.ping(),
    publicUrl: 'http://localhost:3000',
    trustProxy: false,
    sessionTtlHours: 24,
    gotenbergUrl: NO_GOTENBERG,
    ...overrides,
  });
  return { app, db: database.db, club };
}

export async function closeTestDatabase() {
  await database?.close();
  database = undefined;
}

export type TestApp = Awaited<ReturnType<typeof setupTestApp>>['app'];
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A request helper that sends JSON with the given session cookie (none = signed out). */
export function client(app: TestApp, token?: string) {
  return (method: Method, url: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      ...(payload !== undefined && { payload: payload as object }),
      ...(token && { cookies: { [SESSION_COOKIE]: token } }),
    });
}

/** Creates a user (password "correct horse battery staple") and a session for them, skipping the slow login. */
export async function signedInUser(db: Db, clubId: string, username: string, role: Role, ttlHours = 24) {
  const [user] = await db
    .insert(users)
    .values({ clubId, username, passwordHash: await hashPassword(ADMIN.password), role })
    .returning();
  const { token } = await createSession(db, user!.id, ttlHours);
  return { user: user!, token };
}

export async function adminSession(db: Db) {
  const [admin] = await db.select().from(users).limit(1);
  const { token } = await createSession(db, admin!.id, 24);
  return { user: admin!, token };
}

/** A second club with its own admin, to prove nothing leaks across clubs. */
export async function otherClub(db: Db) {
  const [club] = await db.insert(clubs).values({ name: 'Other Club', shortName: 'Other' }).returning();
  const session = await signedInUser(db, club!.id, 'other-admin', 'admin');
  return { club: club!, ...session };
}
