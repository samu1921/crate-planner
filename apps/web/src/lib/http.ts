/** An error response from the API: `code` is stable and translated in the UI (`errors.<code>`). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(code);
  }
}

/** Requests that take longer count as offline, so a hanging connection does not block the UI forever. */
export const DEFAULT_TIMEOUT_MS = 10_000;
/** Rendering a PDF goes through another service and may take a while */
export const BLOB_TIMEOUT_MS = 60_000;

let onUnauthorized: (() => void) | undefined;
/** Called when a request answers 401 `notLoggedIn`: the session ended while the page was open (the shell goes to the login page). */
export function setUnauthorizedHandler(handler: (() => void) | undefined): void {
  onUnauthorized = handler;
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface RequestOptions {
  timeoutMs?: number;
}

/** `path?a=1&b=2` without the undefined/null/empty values, so callers can pass optional filters as they are. */
export function withQuery(path: string, params: Record<string, string | number | boolean | null | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

async function send(method: Method, path: string, body: unknown, timeoutMs: number, controller: AbortController): Promise<Response> {
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(path, {
      method,
      credentials: 'same-origin',
      signal: controller.signal,
      // A file (the club logo) goes as it is, everything else as JSON
      ...(body instanceof Blob
        ? { headers: { 'content-type': body.type }, body }
        : body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'offline');
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the `{ error, details }` body of a failed response into an ApiError. */
async function failure(response: Response, controller: AbortController): Promise<ApiError> {
  let data: { error?: string; details?: unknown } = {};
  try {
    data = (await response.json()) as typeof data;
  } catch {
    // A body cut off by the timeout or the network is a connection problem, not an answer.
    if (controller.signal.aborted) return new ApiError(0, 'offline');
  }
  return new ApiError(response.status, data.error ?? 'unknown', data.details);
}

export async function api<T>(method: Method, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const response = await send(method, path, body, options.timeoutMs ?? DEFAULT_TIMEOUT_MS, controller);
  if (response.status === 204) return undefined as T;
  if (!response.ok) {
    const error = await failure(response, controller);
    if (error.status === 401 && error.code === 'notLoggedIn') onUnauthorized?.();
    throw error;
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(controller.signal.aborted ? 0 : response.status, controller.signal.aborted ? 'offline' : 'unknown');
  }
}

/** The `filename*` (RFC 5987) or `filename` of a Content-Disposition header. */
export function filenameOf(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const extended = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (extended) {
    try {
      return decodeURIComponent(extended);
    } catch {
      // fall through to the plain filename
    }
  }
  return /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? fallback;
}

/** A binary download (the order PDF) with the filename the server chose. */
export async function apiBlob(path: string, fallbackName = 'download', options: RequestOptions = {}): Promise<{ blob: Blob; filename: string }> {
  const controller = new AbortController();
  const response = await send('GET', path, undefined, options.timeoutMs ?? BLOB_TIMEOUT_MS, controller);
  if (!response.ok) throw await failure(response, controller);
  try {
    return { blob: await response.blob(), filename: filenameOf(response.headers.get('content-disposition'), fallbackName) };
  } catch {
    throw new ApiError(0, 'offline');
  }
}
