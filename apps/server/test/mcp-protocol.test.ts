import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../src/db/schema.js';
import { ApiError } from '../src/errors.js';
import { describeApiError } from '../src/mcp/errors.js';
import { SCOPES, TOOLS, type ToolName } from '../src/mcp/contract.js';
import { call, PUBLIC_URL, setupMcpApp, type McpApp } from './mcp-helpers.js';
import { closeTestDatabase, databaseAvailable } from './setup.js';

const toolNames = Object.keys(TOOLS) as ToolName[];
const readTools = toolNames.filter((n) => TOOLS[n].scope === SCOPES.read);
const CHALLENGE = `resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp", scope="club:read club:write"`;

describe.skipIf(!databaseAvailable)('MCP: transport, authentication and tool surface', () => {
  let app: McpApp;
  const rpc = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${app.baseUrl}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
  const listRequest = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  /** JSON or a single SSE message, whichever the transport chose. */
  const rpcBody = async (response: Response) => {
    const text = await response.text();
    return JSON.parse(response.headers.get('content-type')?.includes('text/event-stream') ? text.split('\n').find((l) => l.startsWith('data:'))!.slice(5) : text);
  };

  beforeAll(async () => {
    app = await setupMcpApp({ mcpAllowedOrigins: ['https://extra.example/'] });
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  describe('HTTP gate', () => {
    it('answers 401 with the discovery challenge when there is no token', async () => {
      const response = await rpc(listRequest);
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe(`Bearer ${CHALLENGE}`);
    });

    it('adds error="invalid_token" for garbage, expired and wrongly scoped tokens', async () => {
      const expired = await app.mint('editor', { ttlSeconds: -60 });
      const otherResource = await app.mint('editor', { resource: `${PUBLIC_URL}/other` });
      for (const token of ['garbage', 'x'.repeat(500), expired.token, otherResource.token]) {
        const response = await rpc(listRequest, { authorization: `Bearer ${token}` });
        expect(response.status, token.slice(0, 12)).toBe(401);
        expect(response.headers.get('www-authenticate')).toBe(`Bearer error="invalid_token", ${CHALLENGE}`);
      }
      // a token for the right resource but the wrong scheme is no token at all
      const { token } = await app.mint('editor');
      const basic = await rpc(listRequest, { authorization: `Basic ${token}` });
      expect(basic.headers.get('www-authenticate')).toBe(`Bearer ${CHALLENGE}`);
    });

    it('rejects a foreign Origin with 403 and lets the known ones through', async () => {
      const { token } = await app.mint('editor');
      const authorization = `Bearer ${token}`;
      expect((await rpc(listRequest, { authorization, origin: 'https://evil.example' })).status).toBe(403);
      // checked before the token: a browser page of another site learns nothing
      expect((await rpc(listRequest, { origin: 'https://evil.example' })).status).toBe(403);
      for (const origin of [PUBLIC_URL, 'https://claude.ai', 'https://claude.com', 'https://extra.example']) {
        expect((await rpc(listRequest, { authorization, origin })).status, origin).toBe(200);
      }
    });

    it('serves POST only (stateless: no event stream, no session to delete)', async () => {
      const { token } = await app.mint('editor');
      for (const method of ['GET', 'DELETE']) {
        const response = await fetch(`${app.baseUrl}/mcp`, { method, headers: { authorization: `Bearer ${token}` } });
        expect(response.status, method).toBe(405);
        expect(response.headers.get('allow')).toBe('POST');
      }
    });

    it('is untouched by the /api CSRF guard and keeps its JSON-only parsing', async () => {
      const { token } = await app.mint('editor');
      const response = await fetch(`${app.baseUrl}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' }, body: 'hello' });
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    });

    it('accepts a 100-line invoice', async () => {
      const { token } = await app.mint('editor');
      const client = await app.connect(token);
      await call(client, 'create_edition', { event: 'Herbstkonzert', year: 2031 });
      const lines = Array.from({ length: 100 }, (_, i) => ({ supplierArticleNo: null, description: `Unbekannter Artikel Nummer ${i} mit einem langen Namen`, packageHint: '20 x 0,50 l', quantity: 1, unitPrice: 12.5, lineTotal: 12.5 }));
      const { data, isError } = await call(client, 'record_invoice', { edition: { event: 'Herbstkonzert', year: 2031 }, lines, total: 1250 });
      expect(isError).toBe(false);
      expect(data).toMatchObject({ status: 'pending_review', unmatchedCount: 100 });
    });
  });

  describe('tool surface per role', () => {
    it('shows a viewer the read tools only, each with title, hints and output schema', async () => {
      const client = await app.connect((await app.mint('viewer')).token);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([...readTools].sort());
      for (const tool of tools) {
        const contract = TOOLS[tool.name as ToolName];
        expect(tool.title, tool.name).toBe(contract.title);
        expect(tool.description, tool.name).toBe(contract.description);
        expect(tool.annotations, tool.name).toMatchObject({ title: contract.title, readOnlyHint: true, destructiveHint: false });
        expect(tool.outputSchema, tool.name).toMatchObject({ type: 'object' });
      }
    });

    it('shows an editor all 18 tools and nothing that deletes', async () => {
      const client = await app.connect((await app.mint('editor')).token);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([...toolNames].sort());
      expect(tools).toHaveLength(18);
      expect(tools.some((t) => /delete|remove/i.test(t.name))).toBe(false);
      for (const tool of tools) {
        expect(tool.annotations, tool.name).toMatchObject({
          destructiveHint: tool.name === 'set_order_lines' || tool.name === 'record_invoice',
          readOnlyHint: TOOLS[tool.name as ToolName].scope === SCOPES.read,
        });
      }
    });

    it('hides the write tools as soon as the role is downgraded, with the same token', async () => {
      const { user, token } = await app.mint('editor');
      const client = await app.connect(token);
      expect((await client.listTools()).tools).toHaveLength(18);
      await app.db.update(users).set({ role: 'viewer' }).where(eq(users.id, user.id));
      expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([...readTools].sort());
    });

    it('explains to a viewer who calls a write tool from a stale list that edit rights are needed', async () => {
      const client = await app.connect((await app.mint('viewer')).token);
      const { summary, isError } = await call(client, 'set_order_lines', { edition: { event: 'Herbstkonzert', year: 2026 }, lines: [{ article: 'Kaiser Export', packages: 1 }] });
      expect(isError).toBe(true);
      expect(summary).toMatch(/^forbidden: .*edit rights/);
    });

    it('answers 403 insufficient_scope when an editor\'s token lacks club:write, so the client can re-authorise', async () => {
      const { token } = await app.mint('editor', { scopes: [SCOPES.read] });
      const authorization = `Bearer ${token}`;
      const listed = await rpcBody(await rpc(listRequest, { authorization }));
      expect(listed.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([...readTools].sort());

      const response = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'create_edition', arguments: { event: 'Herbstkonzert', year: 2040 } } }, { authorization });
      expect(response.status).toBe(403);
      expect(response.headers.get('www-authenticate')).toMatch(/^Bearer error="insufficient_scope".*scope="club:read club:write".*resource_metadata="http:\/\/localhost:3000\/.well-known\/oauth-protected-resource\/mcp"/);
    });

    it('does not let a batch that lists tools reveal the write tools', async () => {
      const { token } = await app.mint('viewer');
      const response = await rpc([listRequest, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_events', arguments: {} } }], { authorization: `Bearer ${token}` });
      const body = await response.text();
      expect(body).not.toContain('create_edition');
    });
  });

  describe('results and errors', () => {
    it('returns structured content that validates against each read tool\'s output schema', async () => {
      // a viewer may forecast (read scope) an edition an editor prepared
      await call(await app.connect((await app.mint('editor')).token), 'create_edition', { event: 'Weihnachtsfeier', year: 2027 });
      const client = await app.connect((await app.mint('viewer')).token);
      const edition = { event: 'Weihnachtsfeier', year: 2025 };
      const inputs: Partial<Record<ToolName, Record<string, unknown>>> = {
        list_events: {},
        get_event_history: { event: 'Weihnachtsfeier' },
        get_edition: { edition },
        list_assortment: {},
        suggest_order: { edition: { event: 'Weihnachtsfeier', year: 2027 } },
      };
      for (const [name, args] of Object.entries(inputs)) {
        const { data, isError, summary } = await call(client, name, args);
        expect(isError, name).toBe(false);
        expect(() => TOOLS[name as ToolName].outputSchema.parse(data), name).not.toThrow();
        expect(summary.length, name).toBeGreaterThan(20);
        expect(summary.length, name).toBeLessThan(5000);
      }
    });

    it('maps service errors to actionable tool errors', async () => {
      const client = await app.connect((await app.mint('editor')).token);
      const edition = { event: 'Herbstkonzert', year: 2026 };

      const conflict = await call(client, 'update_edition', { edition, expectedVersion: 99, notes: 'x' });
      expect(conflict).toMatchObject({ isError: true, summary: 'versionConflict: The edition changed (now version 1). Call get_edition and retry with expectedVersion 1.' });

      const unknown = await call(client, 'set_order_lines', { edition, lines: [{ article: 'Gibt es nicht', packages: 1 }] });
      expect(unknown.isError).toBe(true);
      expect(unknown.summary).toMatch(/^unknownRef: There is no article "Gibt es nicht"/);

      // the same name under two suppliers is ambiguous
      await call(client, 'upsert_supplier', { name: 'Zweiter Händler' });
      await call(client, 'upsert_article', { supplier: 'Zweiter Händler', variety: 'Export', name: 'Kaiser Export', volumeMl: 500, unitsPerPackage: 20 });
      const ambiguous = await call(client, 'set_order_lines', { edition, lines: [{ article: 'Kaiser Export', packages: 1 }] });
      expect(ambiguous.isError).toBe(true);
      expect(ambiguous.summary).toMatch(/^ambiguousRef: "Kaiser Export" matches several article entries: "Kaiser Export" \([0-9a-f-]{36}\), "Kaiser Export" \([0-9a-f-]{36}\)\. Ask the user which one/);

      const exists = await call(client, 'create_edition', { event: 'Herbstkonzert', year: 2026 });
      expect(exists.summary).toMatch(/^editionExists: /);

      const missing = await call(client, 'get_edition', { edition: { event: 'Herbstkonzert', year: 2090 } });
      expect(missing.summary).toMatch(/^notFound: The edition does not exist/);

      const invalid = await call(client, 'get_edition', { edition: { year: 2026 } });
      expect(invalid.isError).toBe(true);
      expect(invalid.summary).toContain('Invalid arguments for tool get_edition');
    });

    it('words a forbidden refusal from the service layer for the model', () => {
      expect(describeApiError(new ApiError(403, 'forbidden', { required: 'editor' }))).toMatch(/^forbidden: This needs edit rights \(role editor or higher\)/);
    });

    it('does not leak details of unexpected failures', async () => {
      const { token } = await app.mint('editor');
      const client = await app.connect(token);
      // The PDF renderer answers 500: an ApiError, mapped to its code
      app.gotenberg!.state.status = 500;
      const failed = await call(client, 'render_order_pdf', { edition: { event: 'Weihnachtsfeier', year: 2025 } });
      app.gotenberg!.state.status = 200;
      expect(failed).toMatchObject({ isError: true });
      expect(failed.summary).toMatch(/^pdfRendererUnavailable: /);
      expect(failed.summary).not.toMatch(/boom|at \w+ \(/);
    });

    it('writes summaries in the user\'s language', async () => {
      const edition = { event: 'Weihnachtsfeier', year: 2025 };
      const de = await call(await app.connect((await app.mint('viewer', { locale: 'de' })).token), 'get_edition', { edition });
      const en = await call(await app.connect((await app.mint('viewer', { locale: 'en' })).token), 'get_edition', { edition });
      expect(de.summary).toContain('Abgerechnet');
      expect(de.summary).toContain('13. Dezember 2025');
      expect(de.summary).toContain('6 Kisten (20 × 0,5 l)');
      expect(en.summary).toContain('Settled');
      expect(en.summary).toContain('December 13, 2025');
      expect(en.summary).toContain('6 crates (20 × 0.5 l)');
    });
  });

  describe('protocol eras', () => {
    it('serves a 2026-07-28 client and a 2025 initialize client the same tools', async () => {
      const { token } = await app.mint('editor');
      const modern = await app.connect(token, 'modern');
      const legacy = await app.connect(token, 'legacy');
      expect((await modern.listTools()).tools.map((t) => t.name)).toEqual((await legacy.listTools()).tools.map((t) => t.name));
      const a = await call(modern, 'get_edition', { edition: { event: 'Weihnachtsfeier', year: 2025 } });
      const b = await call(legacy, 'get_edition', { edition: { event: 'Weihnachtsfeier', year: 2025 } });
      expect(a.data).toEqual(b.data);
    });

    it('serves raw 2025-11-25 JSON-RPC: initialize, tools/list, tools/call', async () => {
      const { token } = await app.mint('editor');
      const headers = { authorization: `Bearer ${token}` };
      const init = await rpcBody(await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } }, headers));
      expect(init.result).toMatchObject({ protocolVersion: '2025-11-25', serverInfo: { name: 'crate-planner' }, capabilities: { tools: expect.anything() } });

      const versioned = { ...headers, 'mcp-protocol-version': '2025-11-25' };
      const listed = await rpcBody(await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, versioned));
      expect(listed.result.tools).toHaveLength(18);

      const called = await rpcBody(await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_events', arguments: {} } }, versioned));
      expect(called.result.isError).toBeFalsy();
      expect(called.result.structuredContent.events.length).toBeGreaterThan(0);
      expect(called.result.content[0].text).toContain('Veranstaltung');
    });
  });
});

