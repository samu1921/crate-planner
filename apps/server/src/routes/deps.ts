import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';

/** Everything a route module needs; grows as later phases add services (PDF renderer, OAuth, …). */
export interface RouteDeps {
  db: Db;
  pingDb: () => Promise<boolean>;
  sessionTtlHours: number;
  /** Cookies get the Secure flag when the public URL is https */
  secureCookies: boolean;
  gotenbergUrl: string;
  publicUrl: string;
  /** Lifetime of signed PDF links (`PDF_LINK_TTL_MINUTES`) */
  pdfLinkTtlMinutes: number;
  /** Extra allowed `Origin` values for `/mcp` (`MCP_ALLOWED_ORIGINS`) */
  mcpAllowedOrigins: string[];
}

export type RouteModule = (app: FastifyInstance, deps: RouteDeps) => Promise<void>;
