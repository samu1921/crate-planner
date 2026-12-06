import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { oauthClients } from '../db/schema.js';
import { CIMD_CACHE_MS, isCimdClientId, type ClientMetadataFetcher } from './cimd.js';
import { hashToken } from './tokens.js';

export type ClientRow = typeof oauthClients.$inferSelect;
export type AuthMethod = ClientRow['tokenEndpointAuthMethod'];

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** https, or plain http on a loopback host (native apps, RFC 8252); no fragments, no credentials. */
export function isValidRedirectUri(value: string): boolean {
  if (value.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
}

const isLoopback = (url: URL) => url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);

/** Exact match, except that loopback redirect URIs may differ in the port (RFC 8252 §7.3: native apps pick a free one). */
export function redirectUriAllowed(registered: readonly string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  let want: URL;
  try {
    want = new URL(requested);
  } catch {
    return false;
  }
  if (!isLoopback(want)) return false;
  return registered.some((candidate) => {
    try {
      const have = new URL(candidate);
      return isLoopback(have) && have.hostname === want.hostname && have.pathname === want.pathname && have.search === want.search;
    } catch {
      return false;
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Dynamic client registration (RFC 7591)
// ---------------------------------------------------------------------------------------------------------------

const httpsUrl = z.url({ protocol: /^https$/ }).max(2000);

const registrationBody = z.object({
  redirect_uris: z.array(z.string()).min(1).max(10),
  client_name: z.string().trim().min(1).max(200).optional(),
  client_uri: httpsUrl.optional(),
  logo_uri: httpsUrl.optional(),
  token_endpoint_auth_method: z.enum(['none', 'client_secret_post', 'client_secret_basic']).default('none'),
  grant_types: z.array(z.enum(['authorization_code', 'refresh_token'])).min(1).default(['authorization_code', 'refresh_token']),
  response_types: z.array(z.literal('code')).min(1).default(['code']),
  scope: z.string().max(500).optional(),
});

export class RegistrationError extends Error {
  constructor(
    readonly code: 'invalid_redirect_uri' | 'invalid_client_metadata',
    message: string,
  ) {
    super(message);
  }
}

export async function registerClient(db: Db, body: unknown, now = new Date()) {
  const parsed = registrationBody.safeParse(body);
  if (!parsed.success) {
    const redirectIssue = parsed.error.issues.some((i) => i.path[0] === 'redirect_uris');
    throw new RegistrationError(redirectIssue ? 'invalid_redirect_uri' : 'invalid_client_metadata', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  const input = parsed.data;
  if (!input.redirect_uris.every(isValidRedirectUri)) throw new RegistrationError('invalid_redirect_uri', 'redirect_uris must be https URLs or http loopback URLs without fragment');

  const clientId = randomUUID();
  const secret = input.token_endpoint_auth_method === 'none' ? null : randomBytes(32).toString('base64url');
  const metadata = {
    redirect_uris: input.redirect_uris,
    token_endpoint_auth_method: input.token_endpoint_auth_method,
    grant_types: input.grant_types,
    response_types: input.response_types,
    ...(input.client_name && { client_name: input.client_name }),
    ...(input.client_uri && { client_uri: input.client_uri }),
    ...(input.logo_uri && { logo_uri: input.logo_uri }),
    ...(input.scope && { scope: input.scope }),
  };
  await db.insert(oauthClients).values({
    clientId,
    kind: 'dcr',
    secretHash: secret ? hashToken(secret) : null,
    tokenEndpointAuthMethod: input.token_endpoint_auth_method,
    clientName: input.client_name ?? null,
    clientUri: input.client_uri ?? null,
    redirectUris: input.redirect_uris,
    metadata,
  });
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    ...(secret && { client_secret: secret, client_secret_expires_at: 0 }),
    ...metadata,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Client Metadata Documents and lookup
// ---------------------------------------------------------------------------------------------------------------

const optionalText = (max: number) => z.string().trim().max(max).optional().catch(undefined);

const cimdDocument = z.object({
  client_id: z.string(),
  client_name: optionalText(200),
  client_uri: optionalText(2000),
  redirect_uris: z.array(z.string()).min(1).max(20),
  // Shared secrets cannot work without a registration step, so a document may only describe a public client
  token_endpoint_auth_method: z.literal('none').optional(),
});

/** Validates a fetched document against the URL it came from; null when it is not acceptable. */
export function parseClientMetadata(document: unknown, clientId: string) {
  const parsed = cimdDocument.safeParse(document);
  if (!parsed.success || parsed.data.client_id !== clientId) return null;
  if (!parsed.data.redirect_uris.every(isValidRedirectUri)) return null;
  const clientUri = parsed.data.client_uri && z.url({ protocol: /^https?$/ }).safeParse(parsed.data.client_uri).success ? parsed.data.client_uri : null;
  return { name: parsed.data.client_name || null, uri: clientUri, redirectUris: parsed.data.redirect_uris };
}

/**
 * The client behind a `client_id`: a DCR row, or a CIMD client whose document is fetched (and cached in the table for
 * 24 h). Null when unknown, unreachable or invalid; callers never learn why, as it is attacker-controlled input.
 */
export async function resolveClient(db: Db, clientId: string, fetcher: ClientMetadataFetcher, now = new Date()): Promise<ClientRow | null> {
  const [row] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, clientId)).limit(1);
  if (!isCimdClientId(clientId)) return row?.kind === 'dcr' ? row : null;
  if (row && row.kind === 'cimd' && row.fetchedAt && now.getTime() - row.fetchedAt.getTime() < CIMD_CACHE_MS) return row;

  let document: unknown;
  try {
    document = await fetcher(clientId);
  } catch {
    return null;
  }
  const meta = parseClientMetadata(document, clientId);
  if (!meta) return null;
  const values = {
    kind: 'cimd' as const,
    secretHash: null,
    tokenEndpointAuthMethod: 'none' as const,
    clientName: meta.name,
    clientUri: meta.uri,
    redirectUris: meta.redirectUris,
    metadata: document as object,
    fetchedAt: now,
  };
  const [saved] = await db
    .insert(oauthClients)
    .values({ clientId, ...values })
    .onConflictDoUpdate({ target: oauthClients.clientId, set: values })
    .returning();
  return saved ?? null;
}

/** Cached client row without any network access (token and revoke endpoints). */
export async function findClient(db: Db, clientId: string): Promise<ClientRow | null> {
  const [row] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, clientId)).limit(1);
  return row ?? null;
}

export function secretMatches(client: ClientRow, secret: string): boolean {
  if (!client.secretHash) return false;
  const given = Buffer.from(hashToken(secret));
  const stored = Buffer.from(client.secretHash);
  return given.length === stored.length && timingSafeEqual(given, stored);
}
