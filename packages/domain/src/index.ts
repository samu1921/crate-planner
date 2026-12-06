// Public entry of @crate-planner/domain: types plus the functions of api.ts under exactly those names.
import type { DomainApi } from './api.js';
import { describeCategoryTrace, describeForecastLine } from './describe.js';
import { forecast } from './forecast.js';
import { nextOrderNumber, packageLabel } from './format.js';
import { buildEventHistory, isSoldOut, toHistoryEdition } from './history.js';
import { aggregateConsumption } from './invoice/aggregate.js';
import { matchInvoiceLines } from './invoice/match.js';
import { isDepositLine, normalizeArticleName, parsePackageHint, toCents } from './invoice/parse.js';
import { validateInvoice } from './invoice/validate.js';

export * from './types.js';
export type { DomainApi, Translate } from './api.js';
export {
  aggregateConsumption,
  buildEventHistory,
  describeCategoryTrace,
  describeForecastLine,
  forecast,
  isDepositLine,
  isSoldOut,
  matchInvoiceLines,
  nextOrderNumber,
  normalizeArticleName,
  packageLabel,
  parsePackageHint,
  toCents,
  toHistoryEdition,
  validateInvoice,
};

/** Compile-time proof that the exports match the contract in api.ts. */
export const domainApi: DomainApi = {
  aggregateConsumption,
  buildEventHistory,
  describeCategoryTrace,
  describeForecastLine,
  forecast,
  isDepositLine,
  isSoldOut,
  matchInvoiceLines,
  nextOrderNumber,
  normalizeArticleName,
  packageLabel,
  parsePackageHint,
  toCents,
  toHistoryEdition,
  validateInvoice,
};
