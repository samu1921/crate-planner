import { messages } from '@crate-planner/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorText } from '../src/lib/api.js';

const respond = (status: number, body?: unknown) => vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe('api', () => {
  it('returns the parsed body and sends JSON with the session cookie', async () => {
    const fetchMock = respond(200, { user: null });
    vi.stubGlobal('fetch', fetchMock);
    expect(await api('POST', '/api/auth/login', { username: 'a' })).toEqual({ user: null });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', expect.objectContaining({ method: 'POST', credentials: 'same-origin', body: '{"username":"a"}', headers: { 'content-type': 'application/json' } }));
  });

  it('sends a Blob as it is, with its own content type (logo upload)', async () => {
    const fetchMock = respond(200, {});
    vi.stubGlobal('fetch', fetchMock);
    const logo = new Blob(['x'], { type: 'image/png' });
    await api('PUT', '/api/club/logo', logo);
    expect(fetchMock).toHaveBeenCalledWith('/api/club/logo', expect.objectContaining({ body: logo, headers: { 'content-type': 'image/png' } }));
  });

  it('answers undefined for 204', async () => {
    vi.stubGlobal('fetch', respond(204));
    expect(await api('POST', '/api/auth/logout')).toBeUndefined();
  });

  it('maps an error body to ApiError with status, code and details', async () => {
    vi.stubGlobal('fetch', respond(409, { error: 'lastAdmin', details: { x: 1 } }));
    await expect(api('DELETE', '/api/users/1')).rejects.toMatchObject({ status: 409, code: 'lastAdmin', details: { x: 1 } });
  });

  it('maps an unreadable error body to the code "unknown" and a network failure to "offline"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })));
    await expect(api('GET', '/api/club')).rejects.toMatchObject({ status: 502, code: 'unknown' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const error = await api('GET', '/api/club').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: 'offline' });
  });
});

describe('errorText', () => {
  const t = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], messages.en) as string;
  const has = (key: string) => typeof t(key) === 'string';

  it('translates known codes', () => {
    expect(errorText(t, has, new ApiError(409, 'lastAdmin'))).toBe(messages.en.errors.lastAdmin);
  });

  it('falls back to errors.unknown for unknown codes and non-API errors', () => {
    expect(errorText(t, has, new ApiError(500, 'somethingNew'))).toBe(messages.en.errors.unknown);
    expect(errorText(t, has, new Error('boom'))).toBe(messages.en.errors.unknown);
  });

  it('has a message for every error code of the API contract', () => {
    const codes = ['validation', 'invalidStatusTransition', 'substituteCycle', 'referenceCycle', 'ambiguousRef', 'unknownRef', 'imageTooLarge', 'notLoggedIn', 'invalidCredentials', 'forbidden', 'notFound', 'linkExpired', 'versionConflict', 'editionExists', 'editionNotDraft', 'editionSettled', 'inUse', 'usernameTaken', 'lastAdmin', 'cannotDeleteSelf', 'invoiceUnmatched', 'invoiceDiscrepancies', 'forecastStale', 'nameTaken', 'jsonRequired', 'tooManyRequests', 'pdfRendererUnavailable'];
    for (const locale of ['de', 'en'] as const) {
      for (const code of codes) expect(Object.keys(messages[locale].errors), `${locale}: ${code}`).toContain(code);
    }
  });
});
