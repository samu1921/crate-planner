import { and, lt, notExists, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { oauthClients, oauthCodes, oauthGrants, oauthRequests, oauthTokens } from '../db/schema.js';

/** Expired rows are kept this long so a late replay is still recognised as such (rather than "unknown"). */
const GRACE_MS = 7 * 24 * 3600_000;
/** Registered or fetched clients nobody ever connected with */
const UNUSED_CLIENT_MS = 14 * 24 * 3600_000;

/** Housekeeping for the OAuth tables; call periodically. Returns the number of rows removed. */
export async function purgeExpiredOAuth(db: Db, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - GRACE_MS);
  const requests = await db.delete(oauthRequests).where(lt(oauthRequests.expiresAt, now)).returning({ id: oauthRequests.id });
  const codes = await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, cutoff)).returning({ id: oauthCodes.id });
  const tokens = await db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, cutoff)).returning({ id: oauthTokens.id });
  // Open registration lets anyone create client rows: drop the ones that never led to a grant or a token
  const clients = await db
    .delete(oauthClients)
    .where(
      and(
        lt(oauthClients.createdAt, new Date(now.getTime() - UNUSED_CLIENT_MS)),
        notExists(db.select({ one: sql`1` }).from(oauthGrants).where(sql`${oauthGrants.clientId} = ${oauthClients.clientId}`)),
        notExists(db.select({ one: sql`1` }).from(oauthTokens).where(sql`${oauthTokens.clientId} = ${oauthClients.clientId}`)),
      ),
    )
    .returning({ id: oauthClients.clientId });
  return requests.length + codes.length + tokens.length + clients.length;
}
