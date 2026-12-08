/**
 * The typed REST client, one module per area. Import as namespaces so call sites read like the API:
 * `import { editions } from '../lib/api/index.js'` → `editions.getEdition(id)`.
 * Every function returns the parsed JSON body (`undefined` for 204) or throws `ApiError`.
 */
export * as assortment from './assortment.js';
export * as audit from './audit.js';
export * as auth from './auth.js';
export * as club from './club.js';
export * as editions from './editions.js';
export * as events from './events.js';
export * as forecasts from './forecasts.js';
export * as health from './health.js';
export * as invoices from './invoices.js';
export * as oauth from './oauth.js';
export * as users from './users.js';
export type * from './types.js';
