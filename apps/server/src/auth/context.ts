import type { Locale, Role } from '@crate-planner/domain';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '../errors.js';

/** Who is acting, for services and the audit log. REST requests and MCP calls both produce one. */
export interface Actor {
  userId: string;
  clubId: string;
  role: Role;
  locale: Locale;
  channel: 'web' | 'mcp';
  clientId?: string;
}

/** The signed-in user as the web session sees them (everything `/api/auth/me` returns). */
export interface SessionUser {
  id: string;
  username: string;
  role: Role;
  locale: Locale;
  club: { id: string; shortName: string };
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the session hook; null when not signed in. */
    actor: Actor | null;
    sessionUser: SessionUser | null;
  }
}

const RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };

export const hasRole = (role: Role, required: Role) => RANK[role] >= RANK[required];

export const actorOf = (user: SessionUser): Actor => ({
  userId: user.id,
  clubId: user.club.id,
  role: user.role,
  locale: user.locale,
  channel: 'web',
});

/** The acting user of a request that passed `requireRole`. */
export function requireActor(request: FastifyRequest): Actor {
  if (!request.actor) throw new ApiError(401, 'notLoggedIn');
  return request.actor;
}

/** preHandler: signed in with at least the given role (admin > editor > viewer). */
export function requireRole(required: Role) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    const actor = requireActor(request);
    if (!hasRole(actor.role, required)) throw new ApiError(403, 'forbidden', { required });
  };
}
