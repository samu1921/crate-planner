import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Actor } from '../auth/context.js';
import type { Db } from '../db/client.js';
import { oauthClients, oauthCodes, oauthGrants, oauthRequests, oauthTokens } from '../db/schema.js';
import { notFound } from '../errors.js';
import { writeAudit } from '../services/audit.js';
import { errorRedirect, successRedirect } from './authorize.js';
import { hashToken, intersectScopes, parseScopes, formatScopes } from './tokens.js';

export const CODE_TTL_MS = 10 * 60_000;

/** Family id of every token issued from an authorization code; lets a replayed code revoke what it produced. */
export const familyOfCode = (codeId: string): string => {
  const bytes = createHash('sha256').update(`family:${codeId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const hostOf = (uri: string): string => {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
};

const displayName = (client: { clientName: string | null; clientId: string; redirectUris: string[] }) =>
  client.clientName ?? hostOf(client.clientId.startsWith('https://') ? client.clientId : (client.redirectUris[0] ?? client.clientId));

async function loadRequest(db: Db, requestId: string, now: Date) {
  const [row] = await db
    .select({ request: oauthRequests, client: oauthClients })
    .from(oauthRequests)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthRequests.clientId))
    .where(and(eq(oauthRequests.id, requestId), gt(oauthRequests.expiresAt, now)))
    .limit(1);
  return row ?? null;
}

/** What the consent page shows. Unknown and expired requests are indistinguishable (404). */
export async function describeRequest(db: Db, actor: Actor, user: { username: string; club: { shortName: string } }, requestId: string, now = new Date()) {
  const row = await loadRequest(db, requestId, now);
  if (!row) throw notFound('oauthRequest');
  const scopes = parseScopes(row.request.scope);
  const grantable = intersectScopes(scopes, actor.role);
  const [grant] = await db
    .select({ scope: oauthGrants.scope })
    .from(oauthGrants)
    .where(and(eq(oauthGrants.userId, actor.userId), eq(oauthGrants.clientId, row.client.clientId)))
    .limit(1);
  const remembered = parseScopes(grant?.scope);
  return {
    client: { name: displayName(row.client), uri: row.client.clientUri, redirectHost: hostOf(row.request.redirectUri) },
    scopes,
    grantable,
    // A grant that already covers everything asked for: the page says so, but still asks (no silent approval)
    previouslyGranted: grantable.length > 0 && grantable.every((s) => remembered.includes(s)),
    user: { username: user.username, role: actor.role, club: user.club.shortName },
    expiresAt: row.request.expiresAt,
  };
}

/** Approves or denies a pending request; the request is consumed either way. Returns where to send the browser. */
export async function decideRequest(db: Db, publicUrl: string, actor: Actor, requestId: string, approve: boolean, now = new Date()): Promise<string> {
  // Deleting is the claim: two concurrent decisions cannot both produce a code
  const [request] = await db
    .delete(oauthRequests)
    .where(and(eq(oauthRequests.id, requestId), gt(oauthRequests.expiresAt, now)))
    .returning();
  if (!request) throw notFound('oauthRequest');

  const granted = intersectScopes(parseScopes(request.scope), actor.role);
  if (!approve || granted.length === 0) {
    return errorRedirect(request.redirectUri, publicUrl, 'access_denied', request.state, approve ? 'no requested scope is permitted for this user' : 'the user denied the request');
  }

  const code = randomBytes(32).toString('base64url');
  await db.insert(oauthCodes).values({
    id: hashToken(code),
    clientId: request.clientId,
    userId: actor.userId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    scope: formatScopes(granted),
    resource: request.resource,
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
  });
  const [grant] = await db
    .insert(oauthGrants)
    .values({ userId: actor.userId, clientId: request.clientId, scope: formatScopes(granted) })
    .onConflictDoUpdate({ target: [oauthGrants.userId, oauthGrants.clientId], set: { scope: formatScopes(granted) } })
    .returning({ id: oauthGrants.id });
  await writeAudit(db, actor, 'oauth.grant', grant!.id, { clientId: request.clientId, scope: formatScopes(granted) });
  return successRedirect(request.redirectUri, publicUrl, code, request.state);
}

export async function listGrants(db: Db, userId: string) {
  const rows = await db
    .select({ grant: oauthGrants, client: oauthClients })
    .from(oauthGrants)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthGrants.clientId))
    .where(eq(oauthGrants.userId, userId))
    .orderBy(desc(oauthGrants.createdAt));
  return rows.map(({ grant, client }) => ({
    id: grant.id,
    client: { name: displayName(client), uri: client.clientUri },
    scopes: parseScopes(grant.scope),
    createdAt: grant.createdAt,
    lastUsedAt: grant.lastUsedAt,
  }));
}

/** Revokes a grant of the user's own and every token and pending code that came from it. */
export async function revokeGrant(db: Db, actor: Actor, grantId: string, now = new Date()): Promise<void> {
  const [grant] = await db
    .delete(oauthGrants)
    .where(and(eq(oauthGrants.id, grantId), eq(oauthGrants.userId, actor.userId)))
    .returning();
  if (!grant) throw notFound('oauthGrant');
  await db
    .update(oauthTokens)
    .set({ revokedAt: now })
    .where(and(eq(oauthTokens.userId, grant.userId), eq(oauthTokens.clientId, grant.clientId), isNull(oauthTokens.revokedAt)));
  await db.delete(oauthCodes).where(and(eq(oauthCodes.userId, grant.userId), eq(oauthCodes.clientId, grant.clientId)));
  await writeAudit(db, actor, 'oauth.revoke', grant.id, { clientId: grant.clientId });
}
