import type { FastifyInstance, FastifyReply } from 'fastify';
import type { RouteDeps } from '../routes/deps.js';
import { actorOf } from './context.js';
import { findSession, SESSION_COOKIE } from './sessions.js';

export function setSessionCookie(reply: FastifyReply, deps: Pick<RouteDeps, 'secureCookies'>, token: string, expires: Date) {
  reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: deps.secureCookies, path: '/', expires });
}

/** Resolves the session cookie into `request.actor` / `request.sessionUser` for every request. */
export function registerSessionHook(app: FastifyInstance, deps: RouteDeps) {
  app.decorateRequest('actor', null);
  app.decorateRequest('sessionUser', null);
  app.addHook('onRequest', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    const session = await findSession(deps.db, token, deps.sessionTtlHours);
    if (!session) return;
    request.sessionUser = session.user;
    request.actor = actorOf(session.user);
    if (session.refreshedUntil) setSessionCookie(reply, deps, token, session.refreshedUntil);
  });
}
