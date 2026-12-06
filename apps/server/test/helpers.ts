import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Role } from '@crate-planner/domain';
import { sql } from 'drizzle-orm';
import type { Actor } from '../src/auth/context.js';
import type { Db } from '../src/db/client.js';
import { seedFile, type SeedFile } from '../src/seed/format.js';
import { importSeed } from '../src/seed/import.js';
import { setupTestApp, signedInUser } from './setup.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const loadExampleSeed = (): SeedFile => seedFile.parse(JSON.parse(readFileSync(path.join(root, 'data/seed.example.json'), 'utf8')));

/** A service-level actor for a fresh user of the given role (and a session token for REST calls). */
export async function actorWithToken(db: Db, clubId: string, role: Role, channel: Actor['channel'] = 'web') {
  const { user, token } = await signedInUser(db, clubId, `${role}-${Math.random().toString(36).slice(2, 8)}`, role);
  const actor: Actor = { userId: user.id, clubId, role, locale: 'de', channel, ...(channel === 'mcp' && { clientId: 'test-client' }) };
  return { actor, token };
}

/** Test app with the example club imported (both Weihnachtsfeier editions settled through the invoice service). */
export async function setupSeededApp() {
  const setup = await setupTestApp();
  await importSeed(setup.db, loadExampleSeed());
  const editor = await actorWithToken(setup.db, setup.club.id, 'editor');
  const admin = await actorWithToken(setup.db, setup.club.id, 'admin');
  const viewer = await actorWithToken(setup.db, setup.club.id, 'viewer');
  return { ...setup, editor, admin, viewer };
}

export const count = async (db: Db, table: string, where = sql`true`) => {
  const result = await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)} where ${where}`);
  return (result.rows[0] as { n: number }).n;
};
