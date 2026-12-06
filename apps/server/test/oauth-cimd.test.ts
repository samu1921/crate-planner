import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { oauthClients } from '../src/db/schema.js';
import { setClientMetadataFetcher } from '../src/oauth/cimd.js';
import { CALLBACK, authorize, decide, pkce, startRequest, tokenRequest, verify, type Tokens } from './oauth-helpers.js';
import { client, closeTestDatabase, databaseAvailable, setupTestApp, signedInUser, type TestApp } from './setup.js';

const CLIENT_ID = 'https://claude.example/oauth/client-metadata.json';
const goodDocument = (overrides: Record<string, unknown> = {}) => ({
  client_id: CLIENT_ID,
  client_name: 'Claude (CIMD)',
  client_uri: 'https://claude.example',
  redirect_uris: [CALLBACK, 'http://localhost:6000/callback'],
  token_endpoint_auth_method: 'none',
  ...overrides,
});

let app: TestApp;
let db: Awaited<ReturnType<typeof setupTestApp>>['db'];
let editor: { token: string };
let calls: string[];
let document: unknown;
let restore: () => void;

describe.skipIf(!databaseAvailable)('Client ID Metadata Documents', () => {
  beforeAll(async () => {
    const setup = await setupTestApp();
    ({ app, db } = setup);
    editor = await signedInUser(db, setup.club.id, 'erika', 'editor');
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });
  beforeEach(async () => {
    await db.execute(sql`truncate table oauth_clients cascade`);
    calls = [];
    document = goodDocument();
    restore = setClientMetadataFetcher(async (url) => {
      calls.push(url);
      if (document instanceof Error) throw document;
      return document;
    });
  });
  afterEach(() => restore());

  it('runs the whole flow for a client identified by its metadata URL', async () => {
    const pair = pkce();
    const id = await startRequest(app, { clientId: CLIENT_ID, challenge: pair.challenge });
    const view = (await client(app, editor.token)('GET', `/api/oauth/requests/${id}`)).json();
    expect(view.client).toMatchObject({ name: 'Claude (CIMD)', uri: 'https://claude.example', redirectHost: 'claude.ai' });
    const { params } = await decide(app, editor.token, id);
    const response = await tokenRequest(app, { grant_type: 'authorization_code', code: params.get('code')!, code_verifier: pair.verifier, redirect_uri: CALLBACK, client_id: CLIENT_ID });
    expect(response.statusCode).toBe(200);
    const tokens = response.json() as Tokens;
    expect((await verify(db, tokens.access_token))?.clientId).toBe(CLIENT_ID);
    const refreshed = await tokenRequest(app, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: CLIENT_ID });
    expect(refreshed.statusCode).toBe(200);
    // The token endpoint trusts the cached document and does not fetch again
    expect(calls).toHaveLength(1);
  });

  it('accepts the document Claude publishes (extra grant types and fields are ignored)', async () => {
    const claudeId = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
    document = {
      client_id: claudeId,
      client_name: 'Claude',
      client_uri: 'https://claude.ai',
      redirect_uris: [CALLBACK],
      grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
    expect((await authorize(app, { clientId: claudeId })).headers.location).toMatch(/^\/connect\//);
  });

  it('caches the document for 24 hours and then fetches it again', async () => {
    await startRequest(app, { clientId: CLIENT_ID });
    await startRequest(app, { clientId: CLIENT_ID });
    expect(calls).toHaveLength(1);
    const [row] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, CLIENT_ID));
    expect(row).toMatchObject({ kind: 'cimd', clientName: 'Claude (CIMD)', tokenEndpointAuthMethod: 'none', secretHash: null });
    await db.update(oauthClients).set({ fetchedAt: new Date(Date.now() - 25 * 3600_000) });
    document = goodDocument({ client_name: 'Renamed' });
    await startRequest(app, { clientId: CLIENT_ID });
    expect(calls).toHaveLength(2);
    const [updated] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, CLIENT_ID));
    expect(updated!.clientName).toBe('Renamed');
  });

  it('refuses a document whose client_id differs from its URL', async () => {
    document = goodDocument({ client_id: 'https://evil.example/other.json' });
    const response = await authorize(app, { clientId: CLIENT_ID });
    expect(response.statusCode).toBe(400);
    expect(response.headers.location).toBeUndefined();
    expect(await db.select().from(oauthClients)).toHaveLength(0);
  });

  it.each([
    ['unreachable', new Error('connect ECONNREFUSED')],
    ['shared-secret auth method', goodDocument({ token_endpoint_auth_method: 'client_secret_post' })],
    ['no redirect URIs', goodDocument({ redirect_uris: [] })],
    ['plain http redirect', goodDocument({ redirect_uris: ['http://evil.example/cb'] })],
    ['not an object', 'text'],
  ])('refuses a client whose document is %s', async (_name, value) => {
    document = value;
    const response = await authorize(app, { clientId: CLIENT_ID });
    expect(response.statusCode).toBe(400);
    expect(response.headers.location).toBeUndefined();
  });

  it('does not accept a refetch failure as proof once the cache is stale', async () => {
    await startRequest(app, { clientId: CLIENT_ID });
    await db.update(oauthClients).set({ fetchedAt: new Date(Date.now() - 25 * 3600_000) });
    document = new Error('down');
    expect((await authorize(app, { clientId: CLIENT_ID })).statusCode).toBe(400);
  });

  it('never fetches for client ids that are not https URLs', async () => {
    for (const clientId of ['http://claude.example/x.json', 'https://claude.example', 'plain-id']) {
      expect((await authorize(app, { clientId })).statusCode).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it('checks redirect URIs against the document, with loopback ports free', async () => {
    expect((await authorize(app, { clientId: CLIENT_ID, redirectUri: 'http://localhost:61234/callback' })).headers.location).toMatch(/^\/connect\//);
    expect((await authorize(app, { clientId: CLIENT_ID, redirectUri: 'https://claude.ai/elsewhere' })).statusCode).toBe(400);
  });

  it('a DCR client cannot masquerade as a CIMD client id', async () => {
    // A row with a URL-shaped id but kind dcr must not be accepted without a document
    await db.insert(oauthClients).values({
      clientId: 'https://planted.example/doc.json', kind: 'dcr', tokenEndpointAuthMethod: 'none', redirectUris: [CALLBACK], metadata: {},
    });
    document = new Error('nothing there');
    expect((await authorize(app, { clientId: 'https://planted.example/doc.json' })).statusCode).toBe(400);
  });
});
