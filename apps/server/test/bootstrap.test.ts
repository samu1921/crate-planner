import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureAdmin, ensureClub } from '../src/bootstrap.js';
import { clubs, users } from '../src/db/schema.js';
import { closeTestDatabase, databaseAvailable, setupTestApp } from './setup.js';

describe.skipIf(!databaseAvailable)('bootstrap', () => {
  let setup: Awaited<ReturnType<typeof setupTestApp>>;
  beforeAll(async () => {
    setup = await setupTestApp();
  });
  afterAll(async () => {
    await setup.app.close();
    await closeTestDatabase();
  });

  it('creates a club only when none exists and never changes an existing one', async () => {
    const again = await ensureClub(setup.db, 'Another Name', 'Other');
    expect(again.created).toBe(false);
    expect(again.club.id).toBe(setup.club.id);
    expect(await setup.db.select().from(clubs)).toHaveLength(1);
    expect(again.club.name).not.toBe('Another Name');
  });

  it('creates the admin in the club with role admin, once, and checks the password length', async () => {
    expect(await ensureAdmin(setup.db, setup.club.id, 'boss', 'a long enough password')).toBe('created');
    expect(await ensureAdmin(setup.db, setup.club.id, 'boss', 'something else entirely')).toBe('exists');
    expect(await ensureAdmin(setup.db, setup.club.id, undefined, undefined)).toBe('skipped');
    const [boss] = await setup.db.select().from(users).where(eq(users.username, 'boss'));
    expect(boss).toMatchObject({ clubId: setup.club.id, role: 'admin' });
    await expect(ensureAdmin(setup.db, setup.club.id, 'weak', 'short')).rejects.toThrow(/at least 12/);
  });

  it('needs no password for an existing admin and reports a missing one for a new username', async () => {
    await ensureAdmin(setup.db, setup.club.id, 'boss', 'a long enough password');
    expect(await ensureAdmin(setup.db, setup.club.id, 'boss', undefined)).toBe('exists');
    expect(await ensureAdmin(setup.db, setup.club.id, 'newcomer', undefined)).toBe('passwordMissing');
    expect(await setup.db.select().from(users).where(eq(users.username, 'newcomer'))).toHaveLength(0);
  });
});
