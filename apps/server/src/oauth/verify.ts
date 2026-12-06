/** Contract (Phase 4): bearer token check for `/mcp`. Used by the MCP route (4B); tokens are issued by 4A. */
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Actor } from '../auth/context.js';
import type { Db } from '../db/client.js';
import { oauthTokens, users } from '../db/schema.js';
import type { Scope } from '../mcp/contract.js';
import { hashToken, intersectScopes, parseScopes } from './tokens.js';

export interface McpAuth extends Actor {
  channel: 'mcp';
  clientId: string;
  /** Effective scopes: token scopes ∩ the user's current role (a demoted user loses write tools at once). */
  scopes: Scope[];
}

/**
 * The actor behind an access token, or null when the token is unknown, not an access token, expired, revoked, or
 * issued for another resource (RFC 8707 audience check). Never throws for bad tokens.
 */
export async function verifyAccessToken(db: Db, token: string, expectedResource: string, now = new Date()): Promise<McpAuth | null> {
  if (!token || token.length > 200) return null;
  const [row] = await db
    .select({ token: oauthTokens, user: { id: users.id, clubId: users.clubId, role: users.role, locale: users.locale } })
    .from(oauthTokens)
    .innerJoin(users, eq(users.id, oauthTokens.userId))
    .where(and(eq(oauthTokens.id, hashToken(token)), eq(oauthTokens.kind, 'access'), isNull(oauthTokens.revokedAt), gt(oauthTokens.expiresAt, now)))
    .limit(1);
  if (!row || row.token.resource !== expectedResource) return null;
  return {
    userId: row.user.id,
    clubId: row.user.clubId,
    role: row.user.role,
    locale: row.user.locale,
    channel: 'mcp',
    clientId: row.token.clientId,
    scopes: intersectScopes(parseScopes(row.token.scope), row.user.role),
  };
}
