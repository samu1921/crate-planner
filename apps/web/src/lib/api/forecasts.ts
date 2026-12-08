import { api, withQuery } from '../http.js';
import type { Edition, Forecast, ForecastApply, ForecastRequestBody, Id, Locale } from './types.js';

/** Runs and stores a forecast; changes nothing in the order. Explanations are rendered in `locale` (default: the user's). */
export const suggestOrder = (editionId: Id, body: ForecastRequestBody = {}, locale?: Locale) =>
  api<Forecast>('POST', withQuery(`/api/editions/${editionId}/forecast`, { locale }), body);
/** Writes the forecast into the edition's lines. `forecastStale` when the edition changed since, `editionNotDraft`. */
export const applyForecast = (forecastId: Id, body: ForecastApply = {}) => api<Edition>('POST', `/api/forecasts/${forecastId}/apply`, body);
