import { toNodeHandler } from '@modelcontextprotocol/node';
import type { AuthInfo } from '@modelcontextprotocol/server';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { verifyAccessToken } from '../oauth/verify.js';
import type { RouteDeps, RouteModule } from '../routes/deps.js';
import { SCOPES } from './contract.js';
import { createMcpEndpoint, type McpRequestExtra, type ToolSurface } from './server.js';

/** An invoice with ~100 lines is a few dozen kB; this leaves room for long notes without inviting abuse. */
const BODY_LIMIT = 2 * 1024 * 1024;

/** Origins that may call `/mcp` from a browser context: ourselves, Claude, and the configured extras. */
function allowedOrigins(deps: RouteDeps): Set<string> {
  const normalise = (value: string) => value.trim().replace(/\/+$/, '');
  return new Set([new URL(deps.publicUrl).origin, 'https://claude.ai', 'https://claude.com', ...deps.mcpAllowedOrigins.map(normalise)]);
}

/**
 * Tool calls need the write tools registered (to explain a refusal); everything else sees only what the token may use.
 * A batch that also lists tools gets the restricted surface, so the listing never leaks tools.
 */
function surfaceOf(body: unknown): ToolSurface {
  const messages = Array.isArray(body) ? body : [body];
  const methods = messages.map((m) => (typeof m === 'object' && m !== null ? (m as { method?: unknown }).method : undefined));
  return methods.includes('tools/call') && !methods.includes('tools/list') ? 'call' : 'list';
}

const bearerToken = (request: FastifyRequest): string | null => /^Bearer\s+(\S+)\s*$/i.exec(request.headers.authorization ?? '')?.[1] ?? null;

/**
 * `POST /mcp`: MCP over Streamable HTTP, stateless. Authentication is the opaque OAuth access token issued by our own
 * authorization server (audience-checked against this URL); the SDK does the protocol work per request.
 */
export const mcpRoutes: RouteModule = async (app, deps) => {
  const publicUrl = deps.publicUrl.replace(/\/+$/, '');
  const resource = `${publicUrl}/mcp`;
  const resourceMetadataUrl = `${publicUrl}/.well-known/oauth-protected-resource/mcp`;
  const origins = allowedOrigins(deps);

  const handler = toNodeHandler(
    createMcpEndpoint({
      db: deps.db,
      publicUrl,
      gotenbergUrl: deps.gotenbergUrl,
      pdfLinkTtlMinutes: deps.pdfLinkTtlMinutes,
      logError: (error) => app.log.error(error),
    }),
    { maxRequestBodySize: BODY_LIMIT, onerror: (error) => app.log.error(error) },
  );

  const unauthorized = (reply: FastifyReply, tokenSent: boolean) =>
    reply
      .code(401)
      .header('WWW-Authenticate', `Bearer ${tokenSent ? 'error="invalid_token", ' : ''}resource_metadata="${resourceMetadataUrl}", scope="${SCOPES.read} ${SCOPES.write}"`)
      .send({ error: 'notLoggedIn' });

  app.route({
    method: ['GET', 'POST', 'DELETE', 'PUT', 'PATCH'],
    url: '/mcp',
    bodyLimit: BODY_LIMIT,
    handler: async (request, reply) => {
      // Stateless server: no GET event stream and no session to delete.
      if (request.method !== 'POST') return reply.code(405).header('Allow', 'POST').send({ error: 'methodNotAllowed' });

      const origin = request.headers.origin;
      if (origin !== undefined && !origins.has(origin)) return reply.code(403).send({ error: 'forbidden', details: { reason: 'origin' } });

      const token = bearerToken(request);
      const auth = token ? await verifyAccessToken(deps.db, token, resource) : null;
      if (!token || !auth) return unauthorized(reply, token !== null);

      const authInfo: AuthInfo = {
        token: token,
        clientId: auth.clientId,
        scopes: auth.scopes,
        resource: new URL(resource),
        resourceMetadataUrl,
        extra: { auth, surface: surfaceOf(request.body) } satisfies McpRequestExtra,
      };
      // The SDK writes the response itself (JSON or SSE), so Fastify must not touch it afterwards.
      reply.hijack();
      Object.assign(request.raw, { auth: authInfo });
      await handler(request.raw, reply.raw, request.body);
    },
  });
};
