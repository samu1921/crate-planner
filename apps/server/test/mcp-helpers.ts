import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { eq } from 'drizzle-orm';
import type { Role } from '@crate-planner/domain';
import type { AppDeps } from '../src/app.js';
import { oauthClients, users } from '../src/db/schema.js';
import { SCOPES, type Scope } from '../src/mcp/contract.js';
import { storeToken } from '../src/oauth/tokens.js';
import { importSeed } from '../src/seed/import.js';
import { loadExampleSeed } from './helpers.js';
import { startFakeGotenberg } from './pdf-helpers.js';
import { setupTestApp, signedInUser } from './setup.js';

export const PUBLIC_URL = 'http://localhost:3000';
export const RESOURCE = `${PUBLIC_URL}/mcp`;
export const ALL_SCOPES = [SCOPES.read, SCOPES.write];

export type Era = 'modern' | 'legacy';

/** The example club, a Fastify app listening on an ephemeral port, a fake PDF renderer, and a token minter. */
export async function setupMcpApp(overrides: Partial<AppDeps> = {}) {
  // Always the fake renderer: these tests steer its answers. The real Gotenberg is covered by pdf-gotenberg.test.ts.
  const gotenberg = await startFakeGotenberg();
  const setup = await setupTestApp({ gotenbergUrl: gotenberg.url, pdfLinkTtlMinutes: 45, ...overrides });
  await importSeed(setup.db, loadExampleSeed());
  await setup.db.insert(oauthClients).values({
    clientId: 'test-client',
    kind: 'dcr',
    tokenEndpointAuthMethod: 'none',
    clientName: 'Test client',
    redirectUris: ['http://localhost/callback'],
    metadata: {},
  });
  await setup.app.listen({ port: 0, host: '127.0.0.1' });
  const address = setup.app.server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  let counter = 0;
  /** A user of the given role with an access token for the MCP resource. */
  async function mint(role: Role, options: { scopes?: Scope[]; locale?: 'de' | 'en'; resource?: string; ttlSeconds?: number } = {}) {
    const { user } = await signedInUser(setup.db, setup.club.id, `mcp-${role}-${++counter}`, role);
    if (options.locale) await setup.db.update(users).set({ locale: options.locale }).where(eq(users.id, user.id));
    const { token } = await storeToken(setup.db, {
      kind: 'access',
      clientId: 'test-client',
      userId: user.id,
      scopes: options.scopes ?? ALL_SCOPES,
      resource: options.resource ?? RESOURCE,
      ttlSeconds: options.ttlSeconds ?? 3600,
    });
    return { user, token };
  }

  const clients: Client[] = [];
  /** An SDK client on the 2026-07-28 revision (`modern`) or the 2025 `initialize` handshake (`legacy`). */
  async function connect(token: string, era: Era = 'modern') {
    const client = new Client(
      { name: 'mcp-test', version: '1.0.0' },
      era === 'modern' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {},
    );
    await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), { authProvider: { token: async () => token } }));
    clients.push(client);
    return client;
  }

  async function close() {
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
    await setup.app.close();
    await gotenberg?.close();
  }

  return { ...setup, baseUrl, mint, connect, close, gotenberg };
}

export type McpApp = Awaited<ReturnType<typeof setupMcpApp>>;

type ToolResult = { content: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean };

/** Calls a tool and returns the result with the first text block (the summary) pulled out. */
export async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as ToolResult;
  return { result, summary: result.content[0]?.text ?? '', data: result.structuredContent as any, isError: result.isError === true };
}
