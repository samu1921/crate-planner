import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { oauthCodes, oauthGrants, oauthTokens, users } from '../db/schema.js';
import { ApiError } from '../errors.js';
import { findClient, secretMatches, type ClientRow } from './clients.js';
import { familyOfCode } from './consent.js';
import { canonicalResource } from './resource.js';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS, formatScopes, hashToken, intersectScopes, parseScopes, storeToken } from './tokens.js';

/** RFC 6749 §5.2 error; `description` is for developers, never shown to users. */
export const oauthError = (status: number, code: string, description?: string) => new ApiError(status, code, description);

const field = z.string().max(4000).optional();
const tokenRequest = z.object({
  grant_type: field,
  code: field,
  redirect_uri: field,
  code_verifier: field,
  client_id: field,
  client_secret: field,
  refresh_token: field,
  scope: field,
  resource: field,
});
export type TokenRequest = z.infer<typeof tokenRequest>;

export function parseTokenRequest(body: unknown): TokenRequest {
  const parsed = tokenRequest.safeParse(body ?? {});
  if (!parsed.success) throw oauthError(400, 'invalid_request', 'malformed parameters');
  return parsed.data;
}

/** `Authorization: Basic base64(id:secret)` with form-encoded parts (RFC 6749 §2.3.1). */
function parseBasic(header: string | undefined): { id: string; secret: string } | null {
  const match = /^Basic\s+([A-Za-z0-9+/=_-]+)$/i.exec(header ?? '');
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 0) return null;
  try {
    return { id: decodeURIComponent(decoded.slice(0, colon).replace(/\+/g, ' ')), secret: decodeURIComponent(decoded.slice(colon + 1).replace(/\+/g, ' ')) };
  } catch {
    return null;
  }
}

/**
 * Authenticates the client per its registered method. Public clients only identify themselves; confidential ones may
 * present the secret in the body or via Basic (clients often mix the two up, and both are equally strong).
 * Returns null when no client is named at all (only revocation allows that).
 */
export async function authenticateClient(db: Db, request: Pick<TokenRequest, 'client_id' | 'client_secret'>, authorization: string | undefined): Promise<ClientRow | null> {
  const basic = parseBasic(authorization);
  const clientId = basic?.id ?? request.client_id;
  if (!clientId) return null;
  if (basic && request.client_id && request.client_id !== basic.id) throw invalidClient(true);
  const client = await findClient(db, clientId);
  if (!client) throw invalidClient(!!basic);
  if (client.tokenEndpointAuthMethod !== 'none') {
    const secret = basic?.secret ?? request.client_secret;
    if (!secret || !secretMatches(client, secret)) throw invalidClient(!!basic);
  }
  return client;
}

const invalidClient = (basic: boolean) => oauthError(401, 'invalid_client', basic ? 'client authentication failed (basic)' : 'client authentication failed');

const verifierPattern = /^[A-Za-z0-9\-._~]{43,128}$/;

function pkceMatches(verifier: string, challenge: string): boolean {
  if (!verifierPattern.test(verifier)) return false;
  const computed = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

/** Reuse of a rotated refresh token within this window does not revoke the family. */
export const REFRESH_REUSE_GRACE_MS = 30_000;

const revokeFamily = (db: Db, familyId: string, now: Date) =>
  db.update(oauthTokens).set({ revokedAt: now }).where(and(eq(oauthTokens.familyId, familyId), isNull(oauthTokens.revokedAt)));

interface Issue {
  client: ClientRow;
  userId: string;
  requested: ReturnType<typeof parseScopes>;
  resource: string;
  familyId: string;
}

/** Issues the access/refresh pair. Effective scopes are re-evaluated against the user's role right now. */
async function issueTokens(db: Db, issue: Issue, now: Date) {
  const [user] = await db.select({ role: users.role }).from(users).where(eq(users.id, issue.userId)).limit(1);
  if (!user) throw oauthError(400, 'invalid_grant', 'user no longer exists');
  const scopes = intersectScopes(issue.requested, user.role);
  if (scopes.length === 0) throw oauthError(400, 'invalid_grant', 'the user may no longer grant the requested scopes');
  const base = { familyId: issue.familyId, clientId: issue.client.clientId, userId: issue.userId, resource: issue.resource };
  const access = await storeToken(db, { ...base, scopes, kind: 'access', ttlSeconds: ACCESS_TOKEN_TTL_SECONDS }, now);
  // The refresh token keeps what was granted, not the role-limited subset, so a user promoted again regains write access
  const refresh = await storeToken(db, { ...base, scopes: issue.requested, kind: 'refresh', ttlSeconds: REFRESH_TOKEN_TTL_SECONDS }, now);
  await db
    .update(oauthGrants)
    .set({ lastUsedAt: now })
    .where(and(eq(oauthGrants.userId, issue.userId), eq(oauthGrants.clientId, issue.client.clientId)));
  return {
    access_token: access.token,
    token_type: 'Bearer' as const,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refresh.token,
    scope: formatScopes(scopes),
  };
}

export async function exchangeCode(db: Db, publicUrl: string, client: ClientRow, request: TokenRequest, now = new Date()) {
  if (!request.code || !request.code_verifier || !request.redirect_uri) throw oauthError(400, 'invalid_request', 'code, code_verifier and redirect_uri are required');
  const codeId = hashToken(request.code);
  const [code] = await db.select().from(oauthCodes).where(eq(oauthCodes.id, codeId)).limit(1);
  if (!code || code.clientId !== client.clientId) throw oauthError(400, 'invalid_grant', 'unknown authorization code');
  if (code.usedAt) {
    // A replayed code means it leaked (or the client is buggy): take back whatever it produced
    await revokeFamily(db, familyOfCode(codeId), now);
    throw oauthError(400, 'invalid_grant', 'authorization code already used');
  }
  if (code.expiresAt <= now) throw oauthError(400, 'invalid_grant', 'authorization code expired');
  if (request.redirect_uri !== code.redirectUri) throw oauthError(400, 'invalid_grant', 'redirect_uri does not match the authorization request');
  if (!pkceMatches(request.code_verifier, code.codeChallenge)) throw oauthError(400, 'invalid_grant', 'PKCE verification failed');
  if (request.resource !== undefined && canonicalResource(publicUrl, request.resource) !== code.resource) throw oauthError(400, 'invalid_target', 'resource does not match the authorization request');

  const [claimed] = await db
    .update(oauthCodes)
    .set({ usedAt: now })
    .where(and(eq(oauthCodes.id, codeId), isNull(oauthCodes.usedAt)))
    .returning({ id: oauthCodes.id });
  if (!claimed) {
    await revokeFamily(db, familyOfCode(codeId), now);
    throw oauthError(400, 'invalid_grant', 'authorization code already used');
  }
  return issueTokens(db, { client, userId: code.userId, requested: parseScopes(code.scope), resource: code.resource, familyId: familyOfCode(codeId) }, now);
}

export async function exchangeRefreshToken(db: Db, publicUrl: string, client: ClientRow, request: TokenRequest, now = new Date()) {
  if (!request.refresh_token) throw oauthError(400, 'invalid_request', 'refresh_token is required');
  const tokenId = hashToken(request.refresh_token);
  const [token] = await db.select().from(oauthTokens).where(and(eq(oauthTokens.id, tokenId), eq(oauthTokens.kind, 'refresh'))).limit(1);
  if (!token || token.clientId !== client.clientId) throw oauthError(400, 'invalid_grant', 'unknown refresh token');
  if (token.revokedAt) throw oauthError(400, 'invalid_grant', 'refresh token revoked');
  if (token.rotatedAt) {
    // Two refreshes racing with the same token (parallel tool calls) are not an attack: inside a short grace window
    // the late one just fails. Later reuse means the token leaked, so the whole family is revoked.
    if (now.getTime() - token.rotatedAt.getTime() > REFRESH_REUSE_GRACE_MS) await revokeFamily(db, token.familyId, now);
    throw oauthError(400, 'invalid_grant', 'refresh token already used');
  }
  if (token.expiresAt <= now) throw oauthError(400, 'invalid_grant', 'refresh token expired');
  if (request.resource !== undefined && canonicalResource(publicUrl, request.resource) !== token.resource) throw oauthError(400, 'invalid_target', 'resource does not match the original grant');

  const held = parseScopes(token.scope);
  let requested = held;
  if (request.scope !== undefined) {
    const asked = request.scope.split(/\s+/).filter(Boolean);
    // May narrow, never widen
    if (asked.length === 0 || !asked.every((s) => held.some((h) => h === s))) throw oauthError(400, 'invalid_scope', 'scope exceeds the original grant');
    requested = held.filter((s) => asked.includes(s));
  }

  const [claimed] = await db
    .update(oauthTokens)
    .set({ rotatedAt: now })
    .where(and(eq(oauthTokens.id, tokenId), isNull(oauthTokens.rotatedAt), isNull(oauthTokens.revokedAt)))
    .returning({ id: oauthTokens.id });
  if (!claimed) throw oauthError(400, 'invalid_grant', 'refresh token already used'); // lost a race, see above
  return issueTokens(db, { client, userId: token.userId, requested, resource: token.resource, familyId: token.familyId }, now);
}

/**
 * RFC 7009. Never reveals whether the token existed. A token only counts when it belongs to the calling client, and
 * revoking either kind ends the whole authorization (a client that drops its access token wants to be signed out).
 */
export async function revokeToken(db: Db, client: ClientRow | null, token: string, now = new Date()): Promise<void> {
  const [row] = await db.select().from(oauthTokens).where(eq(oauthTokens.id, hashToken(token))).limit(1);
  if (!row) return;
  if (client ? client.clientId !== row.clientId : (await findClient(db, row.clientId))?.tokenEndpointAuthMethod !== 'none') return;
  await revokeFamily(db, row.familyId, now);
}
