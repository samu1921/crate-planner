import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, oauthClients, oauthCodes, oauthGrants, oauthRequests, oauthTokens, users } from '../src/db/schema.js';
import { purgeExpiredOAuth } from '../src/oauth/purge.js';
import { hashToken } from '../src/oauth/tokens.js';
import {
  CALLBACK, ISSUER, RESOURCE, authorize, cookieOf, connect, decide, obtainCode, pkce, register, startRequest, tokenRequest, verify, type Tokens,
} from './oauth-helpers.js';
import { ADMIN, client, closeTestDatabase, databaseAvailable, setupTestApp, signedInUser, type TestApp } from './setup.js';

let app: TestApp;
let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
let clubId: string;
let editor: { token: string; user: { id: string } };
let viewer: { token: string; user: { id: string } };

describe.skipIf(!databaseAvailable)('OAuth authorization server', () => {
  beforeAll(async () => {
    const setup = await setupTestApp();
    ({ app, db } = setup);
    clubId = setup.club.id;
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });
  beforeEach(async () => {
    await db.execute(sql`truncate table oauth_clients cascade`);
    await db.delete(auditLog);
    await db.delete(users).where(sql`username <> 'admin'`);
    editor = await signedInUser(db, clubId, 'erika', 'editor');
    viewer = await signedInUser(db, clubId, 'viktor', 'viewer');
  });

  describe('metadata', () => {
    it('serves protected resource metadata at both well-known paths (RFC 9728)', async () => {
      for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
        const response = await app.inject({ method: 'GET', url: path });
        expect(response.statusCode).toBe(200);
        expect(response.headers['access-control-allow-origin']).toBe('*');
        expect(response.json()).toEqual({
          resource: RESOURCE,
          authorization_servers: [ISSUER],
          scopes_supported: ['club:read', 'club:write'],
          bearer_methods_supported: ['header'],
          resource_name: 'crate-planner',
        });
      }
    });

    it('serves authorization server metadata (RFC 8414), also at the OIDC discovery path', async () => {
      const a = (await app.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' })).json();
      const b = (await app.inject({ method: 'GET', url: '/.well-known/openid-configuration' })).json();
      expect(b).toEqual(a);
      expect(a).toMatchObject({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/oauth/authorize`,
        token_endpoint: `${ISSUER}/oauth/token`,
        registration_endpoint: `${ISSUER}/oauth/register`,
        revocation_endpoint: `${ISSUER}/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
      });
      // OAuth fields only: no OpenID Connect claims that would make clients expect an ID token
      expect(a).not.toHaveProperty('jwks_uri');
      expect(a).not.toHaveProperty('userinfo_endpoint');
    });
  });

  describe('dynamic client registration', () => {
    it('registers a public client by default', async () => {
      const { response, body } = await register(app, { client_name: 'My app' });
      expect(response.statusCode).toBe(201);
      expect(body).toMatchObject({ redirect_uris: [CALLBACK], client_name: 'My app', token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
      expect(typeof body.client_id).toBe('string');
      expect(typeof body.client_id_issued_at).toBe('number');
      expect(body).not.toHaveProperty('client_secret');
    });

    it('issues a secret for confidential clients and stores only its hash', async () => {
      const { body } = await register(app, { token_endpoint_auth_method: 'client_secret_post' });
      expect(body.client_secret).toEqual(expect.any(String));
      const [row] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, body.client_id));
      expect(row!.secretHash).toBe(hashToken(body.client_secret));
      expect(JSON.stringify(row!.metadata)).not.toContain(body.client_secret);
    });

    it.each([
      ['plain http redirect', { redirect_uris: ['http://example.org/cb'] }],
      ['redirect with fragment', { redirect_uris: ['https://example.org/cb#x'] }],
      ['custom scheme redirect', { redirect_uris: ['myapp://cb'] }],
      ['no redirect uris', { redirect_uris: [] }],
    ])('rejects %s with invalid_redirect_uri', async (_name, body) => {
      const { response, body: json } = await register(app, body);
      expect(response.statusCode).toBe(400);
      expect(json.error).toBe('invalid_redirect_uri');
    });

    it('rejects unknown auth methods and grant types', async () => {
      expect((await register(app, { token_endpoint_auth_method: 'private_key_jwt' })).body.error).toBe('invalid_client_metadata');
      expect((await register(app, { grant_types: ['password'] })).body.error).toBe('invalid_client_metadata');
    });

    it('accepts loopback http redirect URIs', async () => {
      const { response } = await register(app, { redirect_uris: ['http://localhost:3000/callback', 'http://127.0.0.1/cb', 'http://[::1]:9/cb'] });
      expect(response.statusCode).toBe(201);
    });
  });

  describe('authorization request', () => {
    it('shows a plain error page for an unknown client instead of redirecting', async () => {
      const response = await authorize(app, { clientId: 'nope' });
      expect(response.statusCode).toBe(400);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.headers.location).toBeUndefined();
    });

    it('shows a plain error page for an unregistered redirect URI, in the visitor language', async () => {
      const { body } = await register(app);
      const response = await app.inject({
        method: 'GET',
        url: `/oauth/authorize?response_type=code&client_id=${body.client_id}&redirect_uri=${encodeURIComponent('https://evil.example/cb')}`,
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      });
      expect(response.statusCode).toBe(400);
      expect(response.headers.location).toBeUndefined();
      expect(response.body).toContain('lang="en"');
      expect(response.body).not.toContain('evil.example');
    });

    it('stores the request and sends the browser to the consent page', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id, scope: 'club:read' });
      const [row] = await db.select().from(oauthRequests).where(eq(oauthRequests.id, id));
      expect(row).toMatchObject({ clientId: body.client_id, redirectUri: CALLBACK, state: 'st4te', scope: 'club:read', resource: RESOURCE });
      const minutes = (row!.expiresAt.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(9);
      expect(minutes).toBeLessThanOrEqual(10);
    });

    it('defaults resource and scope for legacy clients and accepts a trailing slash', async () => {
      const { body } = await register(app);
      const withoutResource = await startRequest(app, { clientId: body.client_id, resource: null });
      const withSlash = await startRequest(app, { clientId: body.client_id, resource: `${RESOURCE}/` });
      for (const id of [withoutResource, withSlash]) {
        const [row] = await db.select().from(oauthRequests).where(eq(oauthRequests.id, id));
        expect(row).toMatchObject({ resource: RESOURCE, scope: 'club:read club:write' });
      }
    });

    it('ignores unknown extra scopes such as openid or offline_access', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id, scope: 'openid club:read offline_access' });
      const [row] = await db.select().from(oauthRequests).where(eq(oauthRequests.id, id));
      expect(row!.scope).toBe('club:read');
    });

    it.each([
      ['wrong resource', { resource: 'https://other.example/mcp' }, 'invalid_target'],
      ['no supported scope', { scope: 'admin openid' }, 'invalid_scope'],
      ['implicit flow', { extra: { response_type: 'token' } }, 'unsupported_response_type'],
      ['missing PKCE challenge', { extra: { code_challenge: '' } }, 'invalid_request'],
      ['plain PKCE', { extra: { code_challenge_method: 'plain' } }, 'invalid_request'],
    ])('redirects %s to the client with error, state and iss', async (_name, options, error) => {
      const { body } = await register(app);
      const response = await authorize(app, { clientId: body.client_id, state: 'abc 123', ...options });
      expect(response.statusCode).toBe(302);
      const url = new URL(response.headers.location as string);
      expect(`${url.origin}${url.pathname}`).toBe(CALLBACK);
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ error, state: 'abc 123', iss: ISSUER });
    });

    it('rejects a repeated parameter as ambiguous', async () => {
      const { body } = await register(app);
      const query = `response_type=code&client_id=${body.client_id}&redirect_uri=${encodeURIComponent(CALLBACK)}&code_challenge=${pkce().challenge}&code_challenge_method=S256&state=a&state=b`;
      const response = await app.inject({ method: 'GET', url: `/oauth/authorize?${query}` });
      expect(new URL(response.headers.location as string).searchParams.get('error')).toBe('invalid_request');
    });

    it('matches loopback redirect URIs ignoring the port, but nothing else', async () => {
      const { body } = await register(app, { redirect_uris: ['http://localhost:7000/callback', 'https://app.example/cb'] });
      const clientId = body.client_id;
      const ok = await authorize(app, { clientId, redirectUri: 'http://localhost:53211/callback' });
      expect(ok.headers.location).toMatch(/^\/connect\//);
      for (const redirectUri of ['http://localhost:53211/other', 'http://127.0.0.1:7000/callback', 'https://app.example:8443/cb', 'http://app.example/cb']) {
        const response = await authorize(app, { clientId, redirectUri });
        expect(response.statusCode, redirectUri).toBe(400);
      }
    });
  });

  describe('consent', () => {
    it('needs a login', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id });
      expect((await client(app)('GET', `/api/oauth/requests/${id}`)).statusCode).toBe(401);
      expect((await client(app)('POST', `/api/oauth/requests/${id}`, { approve: true })).statusCode).toBe(401);
    });

    it('describes the request for the signed-in user, limited by role', async () => {
      const { body } = await register(app, { client_name: 'Claude', client_uri: 'https://claude.ai' });
      const id = await startRequest(app, { clientId: body.client_id });
      const asEditor = (await client(app, editor.token)('GET', `/api/oauth/requests/${id}`)).json();
      expect(asEditor).toMatchObject({
        client: { name: 'Claude', uri: 'https://claude.ai', redirectHost: 'claude.ai' },
        scopes: ['club:read', 'club:write'],
        grantable: ['club:read', 'club:write'],
        previouslyGranted: false,
        user: { username: 'erika', role: 'editor' },
      });
      const asViewer = (await client(app, viewer.token)('GET', `/api/oauth/requests/${id}`)).json();
      expect(asViewer.grantable).toEqual(['club:read']);
    });

    it('answers 404 for unknown, malformed and expired requests', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id });
      expect((await client(app, editor.token)('GET', '/api/oauth/requests/not-a-uuid')).statusCode).toBe(404);
      expect((await client(app, editor.token)('GET', '/api/oauth/requests/6f1c1d52-0f43-4a43-9a4b-2f1d6f9d3a11')).statusCode).toBe(404);
      await db.update(oauthRequests).set({ expiresAt: new Date(Date.now() - 1000) });
      expect((await client(app, editor.token)('GET', `/api/oauth/requests/${id}`)).statusCode).toBe(404);
      expect((await client(app, editor.token)('POST', `/api/oauth/requests/${id}`, { approve: true })).statusCode).toBe(404);
    });

    it('can be decided only once', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id });
      await decide(app, editor.token, id);
      expect((await client(app, editor.token)('POST', `/api/oauth/requests/${id}`, { approve: true })).statusCode).toBe(404);
    });

    it('denying redirects with access_denied, state and iss and creates nothing', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id, state: 'keep-me' });
      const { params } = await decide(app, editor.token, id, false);
      expect(Object.fromEntries(params)).toMatchObject({ error: 'access_denied', state: 'keep-me', iss: ISSUER });
      expect(params.get('code')).toBeNull();
      expect(await db.select().from(oauthCodes)).toHaveLength(0);
      expect(await db.select().from(oauthGrants)).toHaveLength(0);
    });

    it('approving returns code, state and iss, stores the code hashed and audits the grant', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id, state: 'xyz' });
      const { params } = await decide(app, editor.token, id);
      const code = params.get('code')!;
      expect(params.get('state')).toBe('xyz');
      expect(params.get('iss')).toBe(ISSUER);
      const [row] = await db.select().from(oauthCodes);
      expect(row!.id).toBe(hashToken(code));
      expect(row!.id).not.toBe(code);
      expect(row).toMatchObject({ scope: 'club:read club:write', resource: RESOURCE, userId: editor.user.id });
      const [audit] = await db.select().from(auditLog).where(eq(auditLog.action, 'oauth.grant'));
      expect(audit).toMatchObject({ userId: editor.user.id, channel: 'web' });
    });

    it('a user who may grant nothing requested can only be denied', async () => {
      const { body } = await register(app);
      const id = await startRequest(app, { clientId: body.client_id, scope: 'club:write' });
      const view = (await client(app, viewer.token)('GET', `/api/oauth/requests/${id}`)).json();
      expect(view.grantable).toEqual([]);
      const { params } = await decide(app, viewer.token, id, true);
      expect(params.get('error')).toBe('access_denied');
      expect(await db.select().from(oauthCodes)).toHaveLength(0);
    });

    it('remembers consent: the second request says so but still asks', async () => {
      const first = await register(app);
      const a = await startRequest(app, { clientId: first.body.client_id });
      await decide(app, editor.token, a);
      const b = await startRequest(app, { clientId: first.body.client_id });
      const view = (await client(app, editor.token)('GET', `/api/oauth/requests/${b}`)).json();
      expect(view.previouslyGranted).toBe(true);
      expect(await db.select().from(oauthCodes)).toHaveLength(1);
      await decide(app, editor.token, b);
      expect(await db.select().from(oauthGrants)).toHaveLength(1);
    });
  });

  describe('full flows', () => {
    it('public client: register, authorize, log in, consent, token, verify for the MCP resource', async () => {
      const { body } = await register(app);
      const pair = pkce();
      const id = await startRequest(app, { clientId: body.client_id, challenge: pair.challenge });
      // The SPA sends a signed-out visitor to the login first; this is the same login request it makes
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: ADMIN.username, password: ADMIN.password } });
      const session = cookieOf(login);
      const { params } = await decide(app, session, id);

      const response = await tokenRequest(app, { grant_type: 'authorization_code', code: params.get('code')!, code_verifier: pair.verifier, redirect_uri: CALLBACK, client_id: body.client_id });
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const tokens = response.json() as Tokens;
      expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'club:read club:write' });
      expect(tokens.refresh_token).toEqual(expect.any(String));

      const auth = await verify(db, tokens.access_token);
      expect(auth).toMatchObject({ role: 'admin', channel: 'mcp', clientId: body.client_id, scopes: ['club:read', 'club:write'] });
      expect(await verify(db, tokens.refresh_token)).toBeNull();
      // Audience binding: the same token is useless for any other resource
      const { verifyAccessToken } = await import('../src/oauth/verify.js');
      expect(await verifyAccessToken(db, tokens.access_token, 'https://other.example/mcp')).toBeNull();

      const [stored] = await db.select().from(oauthTokens).where(eq(oauthTokens.id, hashToken(tokens.access_token)));
      expect(stored!.resource).toBe(RESOURCE);
      const grants = (await client(app, session)('GET', '/api/oauth/grants')).json().grants;
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({ client: { name: 'Claude' }, scopes: ['club:read', 'club:write'] });
      expect(grants[0].lastUsedAt).toEqual(expect.any(String));
    });

    it('confidential client with client_secret_post and client_secret_basic', async () => {
      for (const method of ['client_secret_post', 'client_secret_basic'] as const) {
        const { body } = await register(app, { token_endpoint_auth_method: method });
        const { code, verifier } = await obtainCode(app, editor.token, { clientId: body.client_id });
        const params = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK };
        const basic = `Basic ${Buffer.from(`${encodeURIComponent(body.client_id)}:${encodeURIComponent(body.client_secret)}`).toString('base64')}`;
        const wrong = await tokenRequest(app, { ...params, client_id: body.client_id, client_secret: 'wrong' });
        expect(wrong.statusCode).toBe(401);
        expect(wrong.json().error).toBe('invalid_client');
        expect((await tokenRequest(app, { ...params, client_id: body.client_id })).statusCode).toBe(401);
        const ok =
          method === 'client_secret_post'
            ? await tokenRequest(app, { ...params, client_id: body.client_id, client_secret: body.client_secret })
            : await tokenRequest(app, params, { authorization: basic });
        expect(ok.statusCode, method).toBe(200);
        expect((await verify(db, ok.json().access_token))?.userId).toBe(editor.user.id);
      }
    });

    it('answers invalid_client with a Basic challenge when Basic credentials were wrong', async () => {
      const { body } = await register(app, { token_endpoint_auth_method: 'client_secret_basic' });
      const response = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: 'x' }, { authorization: `Basic ${Buffer.from(`${body.client_id}:wrong`).toString('base64')}` });
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toMatch(/^Basic/);
    });

    it('a viewer only ever gets club:read, even when asking for both', async () => {
      const { tokens } = await connect(app, viewer.token);
      expect(tokens.scope).toBe('club:read');
      expect((await verify(db, tokens.access_token))?.scopes).toEqual(['club:read']);
    });

    it('a role downgrade after issue drops club:write at once and restores it on promotion', async () => {
      const { tokens } = await connect(app, editor.token);
      expect((await verify(db, tokens.access_token))?.scopes).toEqual(['club:read', 'club:write']);
      await db.update(users).set({ role: 'viewer' }).where(eq(users.id, editor.user.id));
      expect((await verify(db, tokens.access_token))?.scopes).toEqual(['club:read']);
      await db.update(users).set({ role: 'editor' }).where(eq(users.id, editor.user.id));
      expect((await verify(db, tokens.access_token))?.scopes).toEqual(['club:read', 'club:write']);
    });

    it('after a downgrade a refresh yields only read, but remembers the grant for later', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      await db.update(users).set({ role: 'viewer' }).where(eq(users.id, editor.user.id));
      const refreshed = (await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId })).json() as Tokens;
      expect(refreshed.scope).toBe('club:read');
      await db.update(users).set({ role: 'editor' }).where(eq(users.id, editor.user.id));
      const promoted = (await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: refreshed.refresh_token, client_id: clientId })).json() as Tokens;
      expect(promoted.scope).toBe('club:read club:write');
    });
  });

  describe('token endpoint: authorization_code', () => {
    it('also accepts JSON bodies', async () => {
      const { body } = await register(app);
      const { code, verifier } = await obtainCode(app, editor.token, { clientId: body.client_id });
      const response = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        payload: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: body.client_id },
      });
      expect(response.statusCode).toBe(200);
    });

    it('rejects a wrong PKCE verifier, and the right one still works afterwards', async () => {
      const { body } = await register(app);
      const { code, verifier } = await obtainCode(app, editor.token, { clientId: body.client_id });
      const base = { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: body.client_id };
      const bad = await tokenRequest(app, { ...base, code_verifier: pkce().verifier });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error).toBe('invalid_grant');
      expect((await tokenRequest(app, { ...base, code_verifier: 'short' })).json().error).toBe('invalid_grant');
      expect((await tokenRequest(app, { ...base, code_verifier: verifier })).statusCode).toBe(200);
    });

    it('requires the verifier', async () => {
      const { body } = await register(app);
      const { code } = await obtainCode(app, editor.token, { clientId: body.client_id });
      const response = await tokenRequest(app, { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: body.client_id });
      expect(response.json().error).toBe('invalid_request');
    });

    it('a replayed code is refused and revokes the tokens it produced', async () => {
      const { body } = await register(app);
      const { code, verifier } = await obtainCode(app, editor.token, { clientId: body.client_id });
      const params = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: body.client_id };
      const first = (await tokenRequest(app, params)).json() as Tokens;
      expect((await verify(db, first.access_token))).not.toBeNull();
      const replay = await tokenRequest(app, params);
      expect(replay.statusCode).toBe(400);
      expect(replay.json().error).toBe('invalid_grant');
      expect(await verify(db, first.access_token)).toBeNull();
      expect((await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: body.client_id })).json().error).toBe('invalid_grant');
    });

    it('rejects an expired code, another client and another redirect URI', async () => {
      const { body } = await register(app);
      const other = await register(app);
      const mk = async () => obtainCode(app, editor.token, { clientId: body.client_id });
      const base = (code: string, verifier: string) => ({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: body.client_id });

      let { code, verifier } = await mk();
      await db.update(oauthCodes).set({ expiresAt: new Date(Date.now() - 1000) });
      expect((await tokenRequest(app, base(code, verifier))).json().error).toBe('invalid_grant');

      ({ code, verifier } = await mk());
      const stolen = await tokenRequest(app, { ...base(code, verifier), client_id: other.body.client_id });
      expect(stolen.json().error).toBe('invalid_grant');
      const moved = await tokenRequest(app, { ...base(code, verifier), redirect_uri: 'https://claude.ai/other' });
      expect(moved.json().error).toBe('invalid_grant');
      expect((await tokenRequest(app, base(code, verifier))).statusCode).toBe(200);
    });

    it('binds the code to the resource: a different one is invalid_target', async () => {
      const { body } = await register(app);
      const { code, verifier } = await obtainCode(app, editor.token, { clientId: body.client_id });
      const base = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: body.client_id };
      const wrong = await tokenRequest(app, { ...base, resource: 'https://other.example/mcp' });
      expect(wrong.statusCode).toBe(400);
      expect(wrong.json().error).toBe('invalid_target');
      expect((await tokenRequest(app, { ...base, resource: `${RESOURCE}/` })).statusCode).toBe(200);
    });

    it('answers the RFC 6749 errors for bad requests', async () => {
      const { body } = await register(app);
      expect((await tokenRequest(app, { client_id: body.client_id })).json().error).toBe('invalid_request');
      expect((await tokenRequest(app, { grant_type: 'password', client_id: body.client_id })).json().error).toBe('unsupported_grant_type');
      const unknown = await tokenRequest(app, { grant_type: 'authorization_code', client_id: 'ghost' });
      expect(unknown.statusCode).toBe(401);
      expect(unknown.json().error).toBe('invalid_client');
      expect((await tokenRequest(app, { grant_type: 'authorization_code' })).statusCode).toBe(401);
      const noStore = await tokenRequest(app, { grant_type: 'password', client_id: body.client_id });
      expect(noStore.headers['cache-control']).toBe('no-store');
    });
  });

  describe('token endpoint: refresh_token', () => {
    it('rotates: a new pair in the same family, the old refresh token is spent', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      const response = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
      expect(response.statusCode).toBe(200);
      const next = response.json() as Tokens;
      expect(next.refresh_token).not.toBe(tokens.refresh_token);
      expect(await verify(db, next.access_token)).not.toBeNull();
      const [oldRow] = await db.select().from(oauthTokens).where(eq(oauthTokens.id, hashToken(tokens.refresh_token)));
      const [newRow] = await db.select().from(oauthTokens).where(eq(oauthTokens.id, hashToken(next.refresh_token)));
      expect(oldRow!.rotatedAt).not.toBeNull();
      expect(newRow!.familyId).toBe(oldRow!.familyId);
      expect(newRow!.expiresAt.getTime() - Date.now()).toBeGreaterThan(59 * 24 * 3600_000);
    });

    it('a racing second refresh within the grace window fails without revoking the family', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      const next = (await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId })).json() as Tokens;
      const racing = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
      expect(racing.json().error).toBe('invalid_grant');
      expect(await verify(db, next.access_token)).not.toBeNull();
    });

    it('reuse of a rotated refresh token after the grace window revokes the whole family', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      const next = (await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId })).json() as Tokens;
      await db.update(oauthTokens).set({ rotatedAt: new Date(Date.now() - 60_000) }).where(eq(oauthTokens.id, hashToken(tokens.refresh_token)));
      const replay = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
      expect(replay.json().error).toBe('invalid_grant');
      expect(await verify(db, next.access_token)).toBeNull();
      const again = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: next.refresh_token, client_id: clientId });
      expect(again.json().error).toBe('invalid_grant');
    });

    it('may narrow the scope but never widen it', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      const widened = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, scope: 'club:read admin' });
      expect(widened.json().error).toBe('invalid_scope');
      // A rejected request did not consume the token
      const narrowed = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, scope: 'club:read' });
      expect(narrowed.json().scope).toBe('club:read');
      const widerAgain = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: narrowed.json().refresh_token, client_id: clientId, scope: 'club:read club:write' });
      expect(widerAgain.json().error).toBe('invalid_scope');
    });

    it('checks the resource, the client and expiry', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      const other = await register(app);
      const wrongResource = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource: 'https://other.example/mcp' });
      expect(wrongResource.json().error).toBe('invalid_target');
      const wrongClient = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: other.body.client_id });
      expect(wrongClient.json().error).toBe('invalid_grant');
      await db.update(oauthTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(oauthTokens.id, hashToken(tokens.refresh_token)));
      const expired = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
      expect(expired.json().error).toBe('invalid_grant');
    });
  });

  describe('revocation', () => {
    it('revoking a refresh token ends the whole family and always answers 200', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      const revoke = (token: string, extra: Record<string, string> = {}) =>
        app.inject({ method: 'POST', url: '/oauth/revoke', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ token, client_id: clientId, ...extra }).toString() });
      expect((await revoke('never-issued')).statusCode).toBe(200);
      expect((await revoke(tokens.refresh_token)).statusCode).toBe(200);
      expect(await verify(db, tokens.access_token)).toBeNull();
      const refresh = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
      expect(refresh.json().error).toBe('invalid_grant');
      expect((await revoke(tokens.refresh_token)).statusCode).toBe(200);
    });

    it('ignores tokens that belong to another client', async () => {
      const { tokens } = await connect(app, editor.token);
      const other = await register(app);
      const response = await app.inject({ method: 'POST', url: '/oauth/revoke', payload: { token: tokens.refresh_token, client_id: other.body.client_id } });
      expect(response.statusCode).toBe(200);
      expect(await verify(db, tokens.access_token)).not.toBeNull();
    });

    it('requires authentication from confidential clients', async () => {
      const { body } = await register(app, { token_endpoint_auth_method: 'client_secret_post' });
      const { code, verifier } = await obtainCode(app, editor.token, { clientId: body.client_id });
      const tokens = (await tokenRequest(app, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: body.client_id, client_secret: body.client_secret })).json() as Tokens;
      const anonymous = await app.inject({ method: 'POST', url: '/oauth/revoke', payload: { token: tokens.access_token } });
      expect(anonymous.statusCode).toBe(200);
      expect(await verify(db, tokens.access_token)).not.toBeNull();
      const wrong = await app.inject({ method: 'POST', url: '/oauth/revoke', payload: { token: tokens.access_token, client_id: body.client_id, client_secret: 'wrong' } });
      expect(wrong.statusCode).toBe(401);
      const ok = await app.inject({ method: 'POST', url: '/oauth/revoke', payload: { token: tokens.access_token, client_id: body.client_id, client_secret: body.client_secret } });
      expect(ok.statusCode).toBe(200);
      expect(await verify(db, tokens.access_token)).toBeNull();
    });
  });

  describe('connected apps (grants)', () => {
    it('lists only the own grants', async () => {
      await connect(app, editor.token);
      await connect(app, viewer.token);
      const mine = (await client(app, editor.token)('GET', '/api/oauth/grants')).json().grants;
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ scopes: ['club:read', 'club:write'], lastUsedAt: expect.any(String), createdAt: expect.any(String) });
      expect((await client(app)('GET', '/api/oauth/grants')).statusCode).toBe(401);
    });

    it('revoking a grant kills its tokens and codes and is audited', async () => {
      const { clientId, tokens } = await connect(app, editor.token);
      const pending = await obtainCode(app, editor.token, { clientId });
      const [grant] = await db.select().from(oauthGrants);
      const response = await client(app, editor.token)('DELETE', `/api/oauth/grants/${grant!.id}`);
      expect(response.statusCode).toBe(204);
      expect(await verify(db, tokens.access_token)).toBeNull();
      const refresh = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
      expect(refresh.json().error).toBe('invalid_grant');
      const code = await tokenRequest(app, { grant_type: 'authorization_code', code: pending.code, code_verifier: pending.verifier, redirect_uri: CALLBACK, client_id: clientId });
      expect(code.json().error).toBe('invalid_grant');
      expect((await client(app, editor.token)('GET', '/api/oauth/grants')).json().grants).toEqual([]);
      const [audit] = await db.select().from(auditLog).where(eq(auditLog.action, 'oauth.revoke'));
      expect(audit).toMatchObject({ userId: editor.user.id, entityId: grant!.id });
    });

    it('cannot revoke somebody else\'s grant', async () => {
      await connect(app, editor.token);
      const [grant] = await db.select().from(oauthGrants);
      expect((await client(app, viewer.token)('DELETE', `/api/oauth/grants/${grant!.id}`)).statusCode).toBe(404);
      expect((await client(app, editor.token)('DELETE', '/api/oauth/grants/nope')).statusCode).toBe(404);
      expect(await db.select().from(oauthGrants)).toHaveLength(1);
    });

    it('one revoked grant leaves other apps of the same user alone', async () => {
      const a = await connect(app, editor.token);
      const b = await connect(app, editor.token);
      const [grantA] = await db.select().from(oauthGrants).where(eq(oauthGrants.clientId, a.clientId));
      await client(app, editor.token)('DELETE', `/api/oauth/grants/${grantA!.id}`);
      expect(await verify(db, a.tokens.access_token)).toBeNull();
      expect(await verify(db, b.tokens.access_token)).not.toBeNull();
    });
  });

  describe('housekeeping', () => {
    it('purges expired requests, old codes and tokens, and unused clients, but keeps live data', async () => {
      const { tokens } = await connect(app, editor.token);
      const idle = await register(app);
      await startRequest(app, { clientId: idle.body.client_id });
      await db.update(oauthRequests).set({ expiresAt: new Date(Date.now() - 1000) });
      const now = new Date(Date.now() + 20 * 24 * 3600_000);
      const removed = await purgeExpiredOAuth(db, now);
      expect(removed).toBeGreaterThanOrEqual(3);
      expect(await db.select().from(oauthRequests)).toHaveLength(0);
      expect(await db.select().from(oauthCodes)).toHaveLength(0);
      // The idle client never got a grant; the connected one is still there with its (not yet expired) tokens
      expect((await db.select().from(oauthClients)).map((c) => c.clientId)).not.toContain(idle.body.client_id);
      expect(await verify(db, tokens.access_token)).toBeNull(); // access token expired after one hour
      expect(await db.select().from(oauthTokens).where(eq(oauthTokens.id, hashToken(tokens.refresh_token)))).toHaveLength(1);
    });
  });
});
