import { createMcpHandler, McpServer, type CallToolResult, type McpHttpHandler } from '@modelcontextprotocol/server';
import { translator } from '../i18n.js';
import type { Db } from '../db/client.js';
import type { McpAuth } from '../oauth/verify.js';
import { SCOPES, TOOLS, type ToolName } from './contract.js';
import { errorResult, toolError } from './errors.js';
import { IMPLS, type ToolContext, type ToolResult } from './tools.js';

export interface McpDeps {
  db: Db;
  publicUrl: string;
  gotenbergUrl: string;
  pdfLinkTtlMinutes: number;
  /** Where unexpected errors go (the stack never reaches the client). */
  logError: (error: unknown) => void;
}

/**
 * `list`: only the tools the token may use are visible. `call`: the write tools are registered as well, so that
 * calling one with a read-only token explains what is missing instead of failing with "tool not found".
 */
export type ToolSurface = 'list' | 'call';

/** What the route hands to the SDK as `authInfo.extra`. */
export interface McpRequestExtra extends Record<string, unknown> {
  auth: McpAuth;
  surface: ToolSurface;
}

/** The result text is capped well below the ~150k characters connectors accept. */
const MAX_JSON_TEXT = 90_000;

const INSTRUCTIONS =
  'Drink ordering for the recurring events of a club (crates per article, forecast from past consumption, order PDF, invoice settlement). ' +
  'Find the event and year with list_events, check facts with get_edition, propose quantities with suggest_order and only change the order after the user agreed (apply_suggestion). ' +
  'Never invent quantities, shares or prices: ask the user. Give links from render_order_pdf to the user unchanged.';

function successResult(view: unknown, summary: string): CallToolResult {
  const json = JSON.stringify(view);
  return {
    // The summary leads; the JSON block is for clients that ignore structuredContent and carries the ids needed for follow-up calls.
    content: json.length <= MAX_JSON_TEXT ? [{ type: 'text', text: summary }, { type: 'text', text: json }] : [{ type: 'text', text: summary }],
    structuredContent: view as Record<string, unknown>,
  };
}

const denied = (auth: McpAuth, name: ToolName) =>
  toolError(
    auth.role === 'viewer'
      ? `forbidden: ${name} changes data and needs edit rights (role editor or administrator), but this user may only read. Tell the user to ask an administrator for edit rights; read-only tools still work.`
      : `forbidden: ${name} needs the club:write permission, which this connection was not granted. Tell the user to disconnect and reconnect the connector and allow editing.`,
  );

export function buildMcpServer(deps: McpDeps, auth: McpAuth, surface: ToolSurface): McpServer {
  const server = new McpServer({ name: 'crate-planner', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const locale = auth.locale;
  const ctx: ToolContext = { ...deps, auth, locale, t: translator(locale), pdfLinkTtlMinutes: deps.pdfLinkTtlMinutes };

  for (const name of Object.keys(TOOLS) as ToolName[]) {
    const tool = TOOLS[name];
    const allowed = auth.scopes.includes(tool.scope);
    if (!allowed && surface === 'list') continue;

    const run = IMPLS[name] as (ctx: ToolContext, input: unknown) => Promise<ToolResult>;
    server.registerTool(
      name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        annotations: { title: tool.title, ...tool.annotations },
        // A user who may edit but whose token lacks club:write can fix it by re-authorising: the SDK answers 403
        // insufficient_scope. A viewer cannot, so that case stays an in-band explanation (no endless consent loop).
        ...(!allowed && auth.role !== 'viewer' && {
          scopeChallenge: () => ({ scopes: [SCOPES.read, SCOPES.write] as const, errorDescription: `${name} needs the ${SCOPES.write} scope` }),
        }),
      },
      async (input: unknown): Promise<CallToolResult> => {
        if (!allowed) return denied(auth, name);
        try {
          const { view, summary } = await run(ctx, input);
          return successResult(view, summary);
        } catch (error) {
          return errorResult(error, deps.logError);
        }
      },
    );
  }
  return server;
}

/** The Streamable HTTP handler: 2026-07-28 clients natively, 2025-era clients through the stateless fallback. */
export function createMcpEndpoint(deps: McpDeps): McpHttpHandler {
  return createMcpHandler(
    (context) => {
      const extra = context.authInfo?.extra as McpRequestExtra | undefined;
      // The route only dispatches authenticated requests; anything else gets no tools at all.
      if (!extra) throw new Error('MCP request without authentication context');
      return buildMcpServer(deps, extra.auth, extra.surface);
    },
    { onerror: deps.logError },
  );
}
