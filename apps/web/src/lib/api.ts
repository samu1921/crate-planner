/**
 * Compatibility entry of the HTTP core: `api`, `ApiError` and `errorText` keep their old import path.
 * New code imports the typed per-area functions from `./api/index.js` and `errorMessage` from `./errors.js`.
 */
export { api, ApiError, DEFAULT_TIMEOUT_MS, setUnauthorizedHandler } from './http.js';
export { errorText } from './errors.js';
