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

export async function api<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(path, {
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
    }
    if (response.status === 204) return undefined as T;
    let data: { error?: string; details?: unknown };
    try {
      data = (await response.json()) as typeof data;
    } catch {
      // A body cut off by the timeout or the network is a connection problem, not an answer.
      if (controller.signal.aborted) throw new ApiError(0, 'offline');
      data = {};
    }
    if (!response.ok) throw new ApiError(response.status, data.error ?? 'unknown', data.details);
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

type Translate = (key: string) => string;

/** Translated text for any error thrown by an API call: `errors.<code>`, else `errors.unknown`. */
export function errorText(t: Translate, has: (key: string) => boolean, error: unknown): string {
  const key = error instanceof ApiError ? `errors.${error.code}` : '';
  return key && has(key) ? t(key) : t('errors.unknown');
}
