import { z } from 'zod';
import type { Db } from '../db/client.js';
import { oauthRequests } from '../db/schema.js';
import type { ClientMetadataFetcher } from './cimd.js';
import { redirectUriAllowed, resolveClient } from './clients.js';
import { canonicalResource, mcpResourceUrl } from './resource.js';
import { ALL_SCOPES, formatScopes } from './tokens.js';
import type { Scope } from '../mcp/contract.js';

export const REQUEST_TTL_MS = 10 * 60_000;

export interface AuthorizeDeps {
  db: Db;
  publicUrl: string;
  fetcher: ClientMetadataFetcher;
}

/** Redirects to the client with an OAuth error (RFC 6749 §4.1.2.1 plus the RFC 9207 `iss` parameter). */
export function errorRedirect(redirectUri: string, issuer: string, error: string, state: string | null | undefined, description?: string): string {
  const url = new URL(redirectUri);
  url.searchParams.set('error', error);
  if (description) url.searchParams.set('error_description', description);
  if (state) url.searchParams.set('state', state);
  url.searchParams.set('iss', issuer);
  return url.toString();
}

export function successRedirect(redirectUri: string, issuer: string, code: string, state: string | null | undefined): string {
  const url = new URL(redirectUri);
  url.searchParams.set('code', code);
  if (state) url.searchParams.set('state', state);
  url.searchParams.set('iss', issuer);
  return url.toString();
}

export type AuthorizeOutcome =
  /** Client or redirect URI cannot be trusted: show an error page, never redirect */
  | { kind: 'page'; reason: 'invalidClient' | 'invalidRedirectUri' }
  | { kind: 'redirect'; location: string };

const MAX_STATE = 2000;
const challenge = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);

/** A parameter that must appear at most once; repeated ones make the whole request ambiguous. */
function single(query: Record<string, unknown>, key: string): string | undefined | null {
  const value = query[key];
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : null;
}

export async function startAuthorization(deps: AuthorizeDeps, query: Record<string, unknown>, now = new Date()): Promise<AuthorizeOutcome> {
  const clientId = single(query, 'client_id');
  if (!clientId || clientId.length > 2000) return { kind: 'page', reason: 'invalidClient' };
  const client = await resolveClient(deps.db, clientId, deps.fetcher, now);
  if (!client) return { kind: 'page', reason: 'invalidClient' };

  let redirectUri = single(query, 'redirect_uri');
  // A client with exactly one non-loopback URI may omit it (OAuth 2.1 §4.1.1)
  if (redirectUri === undefined && client.redirectUris.length === 1 && client.redirectUris[0]!.startsWith('https://')) redirectUri = client.redirectUris[0];
  if (!redirectUri || !redirectUriAllowed(client.redirectUris, redirectUri)) return { kind: 'page', reason: 'invalidRedirectUri' };

  // From here on the redirect URI is verified, so errors travel back to the client
  const state = single(query, 'state');
  const fail = (error: string, description: string): AuthorizeOutcome => ({
    kind: 'redirect',
    location: errorRedirect(redirectUri, deps.publicUrl, error, typeof state === 'string' ? state.slice(0, MAX_STATE) : null, description),
  });

  if (state === null || (state !== undefined && state.length > MAX_STATE)) return fail('invalid_request', 'state is invalid');
  const responseType = single(query, 'response_type');
  if (responseType !== 'code') return fail(responseType === undefined || responseType === null ? 'invalid_request' : 'unsupported_response_type', 'response_type must be code');

  const codeChallenge = single(query, 'code_challenge');
  const method = single(query, 'code_challenge_method');
  if (!codeChallenge || !challenge.safeParse(codeChallenge).success) return fail('invalid_request', 'code_challenge (S256) is required');
  if (method !== 'S256') return fail('invalid_request', 'code_challenge_method must be S256');

  const rawResource = single(query, 'resource');
  if (rawResource === null) return fail('invalid_target', 'only one resource is supported');
  const resource = rawResource === undefined ? mcpResourceUrl(deps.publicUrl) : canonicalResource(deps.publicUrl, rawResource);
  if (!resource) return fail('invalid_target', 'resource must be the MCP endpoint of this server');

  const rawScope = single(query, 'scope');
  if (rawScope === null) return fail('invalid_scope', 'scope is invalid');
  const requested = (rawScope ?? '').split(/\s+/).filter(Boolean);
  let scopes: Scope[];
  // Unknown scopes (e.g. `openid`, `offline_access` some clients always send) are ignored, not fatal (RFC 6749 §3.3
  // lets the server grant a different set); only a request with no supported scope at all is refused.
  const known = ALL_SCOPES.filter((s) => requested.includes(s));
  if (requested.length === 0) scopes = [...ALL_SCOPES];
  else if (known.length > 0) scopes = known;
  else return fail('invalid_scope', `supported scopes: ${ALL_SCOPES.join(' ')}`);

  const [request] = await deps.db
    .insert(oauthRequests)
    .values({
      clientId: client.clientId,
      redirectUri,
      state: state ?? null,
      codeChallenge,
      scope: formatScopes(scopes),
      resource,
      expiresAt: new Date(now.getTime() + REQUEST_TTL_MS),
    })
    .returning({ id: oauthRequests.id });
  return { kind: 'redirect', location: `/connect/${request!.id}` };
}
