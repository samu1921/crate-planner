// The service layer shared by REST routes and MCP tools: every function takes (db, actor, input) and returns a view.
export * from './assortment.js';
export * from './editions.js';
export * from './events.js';
export * from './forecasts.js';
export * from './invoices.js';
export { resolveEdition, resolveRef, findByName } from './refs.js';
export { assertRole } from './support.js';
