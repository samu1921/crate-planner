import { assortmentRoutes } from './assortment.js';
import type { RouteModule } from './deps.js';
import { editionRoutes } from './editions.js';
import { eventRoutes } from './events.js';
import { forecastRoutes } from './forecasts.js';
import { invoiceRoutes } from './invoices.js';

/** The REST routes over the service layer (everything except auth, users, club, audit and PDF). */
export const apiRoutes: RouteModule = async (app, deps) => {
  for (const register of [assortmentRoutes, eventRoutes, editionRoutes, forecastRoutes, invoiceRoutes]) await register(app, deps);
};
