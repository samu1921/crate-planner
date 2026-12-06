import formbody from '@fastify/formbody';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireActor, requireRole } from '../auth/context.js';
import { ApiError, notFound, parse } from '../errors.js';
import { translator } from '../i18n.js';
import { startAuthorization } from '../oauth/authorize.js';
import { getClientMetadataFetcher } from '../oauth/cimd.js';
import { registerClient, RegistrationError } from '../oauth/clients.js';
import { decideRequest, describeRequest, listGrants, revokeGrant } from '../oauth/consent.js';
import { authenticateClient, exchangeCode, exchangeRefreshToken, oauthError, parseTokenRequest, revokeToken } from '../oauth/exchange.js';
import { authorizationServerMetadata, protectedResourceMetadata } from '../oauth/metadata.js';
import type { RouteDeps, RouteModule } from './deps.js';

const decision = z.object({ approve: z.boolean() });
const uuid = z.uuid();

/** Claude's traffic arrives from a shared address range, so these limits are per IP but generous. */
const limits = {
  register: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  authorize: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  token: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  revoke: { rateLimit: { max: 60, timeWindow: '1 minute' } },
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The authorize endpoint talks to a browser, not an API client: a plain page in the visitor's language. */
function errorPage(reply: FastifyReply, acceptLanguage: string | undefined, reason: 'invalidClient' | 'invalidRedirectUri') {
  const locale = /^\s*en\b/i.test(acceptLanguage ?? '') ? 'en' : 'de';
  const t = translator(locale);
  const message = reason === 'invalidClient' ? t('connect.authorizeError.invalidClient') : t('connect.authorizeError.invalidRedirectUri');
  const html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(t('connect.authorizeError.title'))}</title><style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5}</style></head><body><h1>${escapeHtml(t('connect.authorizeError.title'))}</h1><p>${escapeHtml(message)}</p></body></html>`;
  return reply
    .code(400)
    .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
    .header('cache-control', 'no-store')
    .type('text/html; charset=utf-8')
    .send(html);
}

/** Errors of the machine endpoints follow RFC 6749 §5.2: `{ error, error_description? }`. */
function useOAuthErrors(scope: FastifyInstance) {
  scope.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    reply.header('cache-control', 'no-store');
    if (error instanceof ApiError) {
      if (error.status === 401 && request.headers.authorization?.toLowerCase().startsWith('basic ')) reply.header('www-authenticate', 'Basic realm="oauth"');
      return reply.code(error.status).send({ error: error.code, ...(typeof error.details === 'string' && { error_description: error.details }) });
    }
    if (error.statusCode === 429) return reply.code(429).send({ error: 'tooManyRequests' });
    if (error.statusCode && error.statusCode < 500) return reply.code(400).send({ error: 'invalid_request', error_description: 'malformed request' });
    request.log.error(error);
    return reply.code(500).send({ error: 'server_error' });
  });
}

/** Browser-based MCP clients call these endpoints cross-origin; no cookies are involved, so any origin is fine. */
function allowCors(scope: FastifyInstance, paths: string[], methods: string) {
  scope.addHook('onRequest', async (_request, reply) => {
    reply.header('access-control-allow-origin', '*');
  });
  for (const path of paths) {
    scope.options(path, async (_request, reply) =>
      reply
        .header('access-control-allow-methods', methods)
        .header('access-control-allow-headers', 'content-type, authorization, mcp-protocol-version')
        .header('access-control-max-age', '86400')
        .code(204)
        .send(),
    );
  }
}

export const oauthRoutes: RouteModule = async (app, deps) => {
  metadataRoutes(app, deps);
  await app.register(async (scope) => registrationRoutes(scope, deps));
  await app.register(async (scope) => tokenRoutes(scope, deps));
  authorizeRoute(app, deps);
  consentRoutes(app, deps);
};

function metadataRoutes(app: FastifyInstance, deps: RouteDeps) {
  const documents: Record<string, unknown> = {
    '/.well-known/oauth-protected-resource/mcp': protectedResourceMetadata(deps.publicUrl),
    '/.well-known/oauth-protected-resource': protectedResourceMetadata(deps.publicUrl),
    '/.well-known/oauth-authorization-server': authorizationServerMetadata(deps.publicUrl),
    '/.well-known/openid-configuration': authorizationServerMetadata(deps.publicUrl),
  };
  for (const [path, document] of Object.entries(documents)) {
    app.get(path, async (_request, reply) => reply.header('access-control-allow-origin', '*').header('cache-control', 'public, max-age=300').send(document));
    app.options(path, async (_request, reply) =>
      reply.header('access-control-allow-origin', '*').header('access-control-allow-methods', 'GET, OPTIONS').header('access-control-allow-headers', 'mcp-protocol-version').code(204).send(),
    );
  }
}

function registrationRoutes(scope: FastifyInstance, deps: RouteDeps) {
  useOAuthErrors(scope);
  allowCors(scope, ['/oauth/register'], 'POST, OPTIONS');
  scope.post('/oauth/register', { config: limits.register }, async (request, reply) => {
    try {
      return reply.code(201).header('cache-control', 'no-store').send(await registerClient(deps.db, request.body));
    } catch (error) {
      if (error instanceof RegistrationError) throw oauthError(400, error.code, error.message);
      throw error;
    }
  });
}

function tokenRoutes(scope: FastifyInstance, deps: RouteDeps) {
  const { db, publicUrl } = deps;
  // Token requests are forms (RFC 6749); JSON stays accepted by the default parser. Scoped so no other route takes forms.
  scope.register(formbody);
  useOAuthErrors(scope);
  allowCors(scope, ['/oauth/token', '/oauth/revoke'], 'POST, OPTIONS');

  scope.post('/oauth/token', { config: limits.token }, async (request, reply) => {
    const body = parseTokenRequest(request.body);
    const client = await authenticateClient(db, body, request.headers.authorization);
    if (!client) throw oauthError(401, 'invalid_client', 'client authentication required');
    reply.header('cache-control', 'no-store').header('pragma', 'no-cache');
    switch (body.grant_type) {
      case 'authorization_code':
        return exchangeCode(db, publicUrl, client, body);
      case 'refresh_token':
        return exchangeRefreshToken(db, publicUrl, client, body);
      case undefined:
        throw oauthError(400, 'invalid_request', 'grant_type is required');
      default:
        throw oauthError(400, 'unsupported_grant_type', 'supported: authorization_code, refresh_token');
    }
  });

  scope.post('/oauth/revoke', { config: limits.revoke }, async (request, reply) => {
    const raw = (request.body ?? {}) as Record<string, unknown>;
    const token = typeof raw.token === 'string' ? raw.token : undefined;
    const client = await authenticateClient(db, parseTokenRequest(raw), request.headers.authorization);
    if (token && token.length <= 200) await revokeToken(db, client, token);
    return reply.header('cache-control', 'no-store').code(200).send();
  });
}

function authorizeRoute(app: FastifyInstance, deps: RouteDeps) {
  app.get('/oauth/authorize', { config: limits.authorize }, async (request, reply) => {
    const outcome = await startAuthorization(
      { db: deps.db, publicUrl: deps.publicUrl, fetcher: getClientMetadataFetcher() },
      request.query as Record<string, unknown>,
    );
    if (outcome.kind === 'page') return errorPage(reply, request.headers['accept-language'], outcome.reason);
    return reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer').redirect(outcome.location, 302);
  });
}

function consentRoutes(app: FastifyInstance, deps: RouteDeps) {
  const { db } = deps;
  const requestId = (params: unknown) => {
    const parsed = uuid.safeParse((params as { id?: string }).id);
    if (!parsed.success) throw notFound('oauthRequest');
    return parsed.data;
  };

  app.get('/api/oauth/requests/:id', { preHandler: requireRole('viewer') }, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    return describeRequest(db, requireActor(request), request.sessionUser!, requestId(request.params));
  });

  app.post('/api/oauth/requests/:id', { preHandler: requireRole('viewer') }, async (request) => {
    const { approve } = parse(decision, request.body);
    return { redirectTo: await decideRequest(db, deps.publicUrl, requireActor(request), requestId(request.params), approve) };
  });

  app.get('/api/oauth/grants', { preHandler: requireRole('viewer') }, async (request) => ({ grants: await listGrants(db, requireActor(request).userId) }));

  app.delete('/api/oauth/grants/:id', { preHandler: requireRole('viewer') }, async (request, reply) => {
    const parsed = uuid.safeParse((request.params as { id?: string }).id);
    if (!parsed.success) throw notFound('oauthGrant');
    await revokeGrant(db, requireActor(request), parsed.data);
    return reply.code(204).send();
  });
}
