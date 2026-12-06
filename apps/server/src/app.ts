import { existsSync } from 'node:fs';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerSessionHook } from './auth/hook.js';
import type { Db } from './db/client.js';
import { ApiError, validationDetails } from './errors.js';
import { apiRoutes } from './routes/api.js';
import { auditRoutes } from './routes/audit.js';
import { authRoutes } from './routes/auth.js';
import { clubRoutes } from './routes/club.js';
import type { RouteDeps, RouteModule } from './routes/deps.js';
import { mcpRoutes } from './mcp/route.js';
import { healthRoutes } from './routes/health.js';
import { oauthRoutes } from './routes/oauth.js';
import { pdfRoutes } from './routes/pdf.js';
import { userRoutes } from './routes/users.js';

export interface AppDeps {
  db: Db;
  /** Checks the database connection; replaceable in tests. */
  pingDb: () => Promise<boolean>;
  publicUrl: string;
  trustProxy: boolean;
  sessionTtlHours: number;
  gotenbergUrl: string;
  /** Default 60 */
  pdfLinkTtlMinutes?: number;
  /** Default [] */
  mcpAllowedOrigins?: string[];
  logLevel?: string | undefined;
  /** Built SPA; undefined = not served */
  webDist?: string | undefined;
}

/**
 * Route modules in registration order. Later phases append here: OAuth (`/oauth`, `/.well-known`), MCP (`/mcp`),
 * the REST routes over the service layer, and the PDF routes.
 */
const routeModules: RouteModule[] = [healthRoutes, authRoutes, userRoutes, clubRoutes, auditRoutes, apiRoutes, pdfRoutes, oauthRoutes, mcpRoutes];

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Paths owned by the server; everything else that is not a file falls back to the SPA. */
const SERVER_PREFIXES = ['/api', '/oauth', '/.well-known', '/mcp'];
const LOGO_PATH = '/api/club/logo';

const isServerPath = (url: string) => {
  const pathname = url.split('?')[0]!;
  return SERVER_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.logLevel ? { level: deps.logLevel } : false,
    trustProxy: deps.trustProxy,
  });

  await app.register(fastifyCookie);
  // Opt-in per route (login, password change); a global limit would throttle the SPA's normal use.
  await app.register(fastifyRateLimit, { global: false });

  // CSRF protection on top of SameSite cookies: cross-site forms cannot send JSON, so state-changing API requests
  // with any other body type are rejected. The logo upload is the one exception: forms cannot send image types either.
  app.addHook('onRequest', async (request) => {
    if (!MUTATING.has(request.method) || !request.url.startsWith('/api/')) return;
    const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (request.method === 'PUT' && request.url.split('?')[0] === LOGO_PATH && type?.startsWith('image/')) return;
    if (type !== undefined && type !== 'application/json') throw new ApiError(415, 'jsonRequired');
  });

  // Baseline security headers. Framing is forbidden everywhere: the consent page's "Allow access" click must not be
  // clickjackable. Routes that set their own CSP (e.g. the authorize error page) keep it.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', "frame-ancestors 'none'");
    return payload;
  });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.status).send({ error: error.code, ...(error.details !== undefined && { details: error.details }) });
    }
    if (error.name === 'ZodError') return reply.code(400).send({ error: 'validation', details: validationDetails(error as never) });
    const status = error.statusCode;
    if (status === 429) return reply.code(429).send({ error: 'tooManyRequests' });
    if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return request.url.split('?')[0] === LOGO_PATH
        ? reply.code(400).send({ error: 'imageTooLarge' })
        : reply.code(400).send({ error: 'validation', details: [{ path: 'body', code: 'too_big', message: error.message }] });
    }
    if (status === 415) return reply.code(415).send({ error: 'jsonRequired' });
    if (status && status < 500) return reply.code(status).send({ error: 'validation', details: [{ path: 'body', code: error.code ?? 'invalid', message: error.message }] });
    request.log.error(error);
    return reply.code(500).send({ error: 'internal' });
  });

  const routeDeps: RouteDeps = {
    db: deps.db,
    pingDb: deps.pingDb,
    sessionTtlHours: deps.sessionTtlHours,
    secureCookies: deps.publicUrl.startsWith('https://'),
    gotenbergUrl: deps.gotenbergUrl,
    publicUrl: deps.publicUrl,
    pdfLinkTtlMinutes: deps.pdfLinkTtlMinutes ?? 60,
    mcpAllowedOrigins: deps.mcpAllowedOrigins ?? [],
  };
  // Registered directly (not via app.register) so the session hook and content parsers apply to every route.
  registerSessionHook(app, routeDeps);
  for (const register of routeModules) await register(app, routeDeps);

  if (deps.webDist && existsSync(deps.webDist)) {
    await app.register(fastifyStatic, { root: deps.webDist, wildcard: false });
    // SPA fallback: unknown GETs outside the server's own paths get index.html and the Vue router takes over.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !isServerPath(request.url)) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'notFound' });
    });
  } else {
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'notFound' }));
  }

  return app;
}
