/**
 * Contract (Phase 4): opaque OAuth token format shared by the authorization server (4A) and the MCP route (4B).
 * Tokens are 32 random bytes, base64url; only their SHA-256 (base64url) is stored, like session tokens.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Role } from '@crate-planner/domain';
import type { Db } from '../db/client.js';
import { oauthTokens } from '../db/schema.js';
import { SCOPES, type Scope } from '../mcp/contract.js';

export const ACCESS_TOKEN_TTL_SECONDS = 3600;
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 24 * 3600;
export const ALL_SCOPES: Scope[] = [SCOPES.read, SCOPES.write];

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('base64url');

/** Space-separated scope string → known scopes (unknown ones dropped, order of ALL_SCOPES). */
export function parseScopes(scope: string | null | undefined): Scope[] {
  const wanted = new Set((scope ?? '').split(/\s+/).filter(Boolean));
  return ALL_SCOPES.filter((s) => wanted.has(s));
}

export const formatScopes = (scopes: readonly Scope[]): string => ALL_SCOPES.filter((s) => scopes.includes(s)).join(' ');

/** What a role may ever hold: viewers only read. */
export const scopesForRole = (role: Role): Scope[] => (role === 'viewer' ? [SCOPES.read] : [...ALL_SCOPES]);

/** Granted/effective scopes = requested ∩ allowed by the (current) role. */
export const intersectScopes = (requested: readonly Scope[], role: Role): Scope[] => scopesForRole(role).filter((s) => requested.includes(s));

/** Stores a new token row and returns the plain token (shown to the client once). */
export async function storeToken(
  db: Db,
  input: { kind: 'access' | 'refresh'; familyId?: string; clientId: string; userId: string; scopes: readonly Scope[]; resource: string; ttlSeconds: number },
  now = new Date(),
): Promise<{ token: string; familyId: string; expiresAt: Date }> {
  const token = newToken();
  const familyId = input.familyId ?? randomUUID();
  const expiresAt = new Date(now.getTime() + input.ttlSeconds * 1000);
  await db.insert(oauthTokens).values({
    id: hashToken(token),
    kind: input.kind,
    familyId,
    clientId: input.clientId,
    userId: input.userId,
    scope: formatScopes(input.scopes),
    resource: input.resource,
    expiresAt,
  });
  return { token, familyId, expiresAt };
}
