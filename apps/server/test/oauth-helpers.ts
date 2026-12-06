import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../src/db/client.js';
import { SESSION_COOKIE } from '../src/auth/sessions.js';
import { verifyAccessToken } from '../src/oauth/verify.js';
import { client, type TestApp } from './setup.js';

export const ISSUER = 'http://localhost:3000';
export const RESOURCE = `${ISSUER}/mcp`;
export const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

let nextAddress = 1;

/** Each call comes from a fresh address: registration is rate limited per IP and tests register many clients. */
export async function register(app: TestApp, body: Record<string, unknown> = {}) {
  const response = await app.inject({
    method: 'POST',
    url: '/oauth/register',
    remoteAddress: `10.1.${Math.floor(nextAddress / 250)}.${(nextAddress++ % 250) + 1}`,
    payload: { redirect_uris: [CALLBACK], client_name: 'Claude', ...body },
  });
  return { response, body: response.json() as Record<string, any> };
}

export interface AuthorizeOptions {
  clientId: string;
  redirectUri?: string;
  challenge?: string;
  state?: string;
  scope?: string;
  resource?: string | null;
  extra?: Record<string, string>;
}

export function authorizeQuery(o: AuthorizeOptions) {
  const params: Record<string, string> = {
    response_type: 'code',
    client_id: o.clientId,
    redirect_uri: o.redirectUri ?? CALLBACK,
    code_challenge: o.challenge ?? pkce().challenge,
    code_challenge_method: 'S256',
    state: o.state ?? 'st4te',
    ...o.extra,
  };
  if (o.scope !== undefined) params.scope = o.scope;
  if (o.resource !== null) params.resource = o.resource ?? RESOURCE;
  return new URLSearchParams(params).toString();
}

export const authorize = (app: TestApp, o: AuthorizeOptions) => app.inject({ method: 'GET', url: `/oauth/authorize?${authorizeQuery(o)}` });

/** Starts an authorization that must succeed and returns the pending request id. */
export async function startRequest(app: TestApp, o: AuthorizeOptions): Promise<string> {
  const response = await authorize(app, o);
  const location = response.headers.location as string;
  if (response.statusCode !== 302 || !location.startsWith('/connect/')) throw new Error(`authorize failed: ${response.statusCode} ${location ?? response.body}`);
  return location.slice('/connect/'.length);
}

/** Decides a pending request as the given session and returns the redirect target, parsed. */
export async function decide(app: TestApp, session: string, requestId: string, approve = true) {
  const response = await client(app, session)('POST', `/api/oauth/requests/${requestId}`, { approve });
  if (response.statusCode !== 200) throw new Error(`consent failed: ${response.statusCode} ${response.body}`);
  const url = new URL((response.json() as { redirectTo: string }).redirectTo);
  return { url, params: url.searchParams };
}

export function tokenRequest(app: TestApp, params: Record<string, string>, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    payload: new URLSearchParams(params).toString(),
  });
}

/** Full authorization up to a code: authorize → consent → code. */
export async function obtainCode(app: TestApp, session: string, o: AuthorizeOptions & { verifier?: string }) {
  const pair = pkce();
  const requestId = await startRequest(app, { ...o, challenge: pair.challenge });
  const { params } = await decide(app, session, requestId);
  return { code: params.get('code')!, verifier: pair.verifier, params };
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
  expires_in: number;
  token_type: string;
}

/** Everything for a public DCR client: register, authorize, consent, exchange. */
export async function connect(app: TestApp, session: string, o: { redirectUri?: string; scope?: string } = {}) {
  const { body } = await register(app);
  const clientId = body.client_id as string;
  const redirectUri = o.redirectUri ?? CALLBACK;
  const { code, verifier } = await obtainCode(app, session, { clientId, redirectUri, ...(o.scope !== undefined && { scope: o.scope }) });
  const response = await tokenRequest(app, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, client_id: clientId });
  return { clientId, response, tokens: response.json() as Tokens };
}

export const verify = (db: Db, token: string) => verifyAccessToken(db, token, RESOURCE);

export const cookieOf = (response: { cookies: { name: string; value: string }[] }) => response.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
