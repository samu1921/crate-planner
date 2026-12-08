import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../src/lib/api/index.js';
import { ApiError, apiBlob, filenameOf, setUnauthorizedHandler, withQuery } from '../src/lib/http.js';
import { errorMessage } from '../src/lib/errors.js';
import { messages } from '@crate-planner/i18n';
import { jsonResponse, stubFetch } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(undefined);
});

// A real-shaped edition view (REST `GET /api/editions/:id`), as the server builds it in services/views.ts
const editionDetail = {
  editionId: '7f9c0c6e-0000-4000-8000-000000000001',
  event: 'Weihnachtsfeier',
  year: 2026,
  eventDate: '2026-12-11',
  status: 'draft',
  orderNumber: null,
  version: 3,
  handover: 'delivery',
  handoverAt: '2026-12-11T16:00',
  returnAt: null,
  location: 'Vereinsheim',
  invoiceRecipient: null,
  contactName: null,
  contactPhone: null,
  ordererName: 'Erika Muster',
  ordererPhone: null,
  ordererEmail: null,
  headcount: 120,
  notes: null,
  orderDate: null,
  orderAssumed: false,
  supplier: { id: 's1', name: 'Getränke Muster' },
  lines: [
    {
      orderLineId: 'l1',
      article: { id: 'a1', name: 'Kaiser Export' },
      supplierArticleNo: '536',
      variety: { id: 'v1', name: 'Pils' },
      category: { id: 'c1', name: 'Bier' },
      packageLabel: '20 × 0,5 l',
      unitsPerPackage: 20,
      volumeMl: 500,
      suggestedPackages: 4,
      orderedPackages: 5,
      consumedUnits: null,
      soldOut: false,
      manualOverride: true,
      origin: 'manual',
      explanation: null,
    },
  ],
  invoice: null,
  latestForecast: null,
};

describe('API client', () => {
  it('reads an edition with its lines and passes the id in the path', async () => {
    const fetchMock = stubFetch({ [`GET /api/editions/${editionDetail.editionId}`]: editionDetail });
    const edition = await api.editions.getEdition(editionDetail.editionId);
    expect(edition.lines[0]?.article.name).toBe('Kaiser Export');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('leaves unset filters out of the query string', async () => {
    const fetchMock = stubFetch(() => ({ editions: [] }));
    await api.editions.listEditions({ upcoming: true, status: undefined, eventId: 'e1' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/editions?upcoming=true&eventId=e1');
    await api.editions.listEditions();
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/editions');
    expect(withQuery('/x', { a: '', b: 0, c: false })).toBe('/x?b=0&c=false');
  });

  it('sends order lines and the optimistic lock as JSON', async () => {
    const fetchMock = stubFetch(() => editionDetail);
    await api.editions.setOrderLines('e1', { mode: 'merge', lines: [{ articleId: 'a1', packages: 5 }] });
    await api.editions.updateEdition('e1', { expectedVersion: 3, status: 'ordered' });
    const [first, second] = fetchMock.mock.calls;
    expect(first![1]).toMatchObject({ method: 'PUT', body: '{"mode":"merge","lines":[{"articleId":"a1","packages":5}]}' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/editions/e1/lines');
    expect(second![1]).toMatchObject({ method: 'PATCH', body: '{"expectedVersion":3,"status":"ordered"}' });
  });

  it('asks for a forecast in a chosen language and applies it by id', async () => {
    const fetchMock = stubFetch(() => ({}));
    await api.forecasts.suggestOrder('e1', { demandFactor: 1.1 }, 'en');
    await api.forecasts.applyForecast('f1', { overwriteManual: true });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/editions/e1/forecast?locale=en');
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/forecasts/f1/apply');
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: '{"overwriteManual":true}' });
  });

  it('applies an invoice with force defaulting to false, and maps a 409 to ApiError', async () => {
    const fetchMock = stubFetch(() => jsonResponse({ error: 'invoiceDiscrepancies' }, 409));
    const error = await api.invoices.applyInvoice('i1').catch((e) => e);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ body: '{"force":false}' });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'invoiceDiscrepancies' });
  });

  it('sends the logo file as it is and returns the updated club', async () => {
    const fetchMock = stubFetch(() => ({ club: { id: 'c', logoAssetId: 'asset-1' } }));
    const file = new Blob(['x'], { type: 'image/png' });
    const { club } = await api.club.uploadLogo(file);
    expect(club.logoAssetId).toBe('asset-1');
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'PUT', body: file });
    expect(api.club.assetUrl('asset-1')).toBe('/api/assets/asset-1');
  });

  it('tells the shell when the session ended, but not for a wrong password', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    stubFetch(() => jsonResponse({ error: 'invalidCredentials' }, 401));
    await api.auth.login('a', 'b').catch(() => null);
    expect(handler).not.toHaveBeenCalled();
    stubFetch(() => jsonResponse({ error: 'notLoggedIn' }, 401));
    await api.editions.listEditions().catch(() => null);
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe('PDF download', () => {
  it('reads the filename the server chose, also with umlauts', async () => {
    expect(filenameOf(`attachment; filename="Bestellung_Weihnachtsfeier_2026.pdf"; filename*=UTF-8''Bestellung_Weihnachtsfeier_2026.pdf`, 'x.pdf')).toBe('Bestellung_Weihnachtsfeier_2026.pdf');
    expect(filenameOf(`attachment; filename="Bestellung_F_r.pdf"; filename*=UTF-8''Bestellung_F%C3%BCr.pdf`, 'x.pdf')).toBe('Bestellung_Für.pdf');
    expect(filenameOf('attachment; filename="plain.pdf"', 'x.pdf')).toBe('plain.pdf');
    expect(filenameOf(null, 'fallback.pdf')).toBe('fallback.pdf');
  });

  it('fetches the blob with the locale and the server filename', async () => {
    const pdf = new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename*=UTF-8''order%201.pdf` } });
    const fetchMock = stubFetch(() => pdf);
    const { blob, filename } = await apiBlob(api.editions.pdfUrl('e1', 'en'));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/editions/e1/pdf?locale=en');
    expect(filename).toBe('order 1.pdf');
    expect(await blob.text()).toBe('%PDF');
  });

  it('turns a failing renderer into its error code', async () => {
    stubFetch(() => jsonResponse({ error: 'pdfRendererUnavailable' }, 502));
    await expect(apiBlob('/api/editions/e1/pdf')).rejects.toMatchObject({ status: 502, code: 'pdfRendererUnavailable' });
  });
});

describe('errorMessage', () => {
  const lookup = (locale: 'de' | 'en') => (key: string, params: Record<string, unknown> = {}) => {
    const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages[locale]);
    return typeof text === 'string' ? text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? '')) : key;
  };
  const en = lookup('en');

  it('uses errors.<code> and falls back to errors.unknown', () => {
    expect(errorMessage(new ApiError(409, 'versionConflict', { currentVersion: 4 }), en)).toBe(messages.en.errors.versionConflict);
    expect(errorMessage(new ApiError(500, 'brandNew'), en)).toBe(messages.en.errors.unknown);
    expect(errorMessage(new Error('boom'), en)).toBe(messages.en.errors.unknown);
    expect(errorMessage('a string', en)).toBe(messages.en.errors.unknown);
  });

  it('reports a lost connection', () => {
    expect(errorMessage(new ApiError(0, 'offline'), en)).toBe(messages.en.errors.offline);
  });

  it('names the candidates of an ambiguous reference', () => {
    const error = new ApiError(400, 'ambiguousRef', { entity: 'article', ref: 'Cola', candidates: [{ id: '1', name: 'Cola 0,5' }, { id: '2', name: 'Cola 1,0' }] });
    expect(errorMessage(error, en)).toBe('That is ambiguous. Possible matches: Cola 0,5, Cola 1,0.');
    expect(errorMessage(new ApiError(400, 'ambiguousRef'), en)).toBe(messages.en.errors.ambiguousRef);
  });

  it('names the missing reference and the role a forbidden action needs, translated', () => {
    expect(errorMessage(new ApiError(400, 'unknownRef', { entity: 'variety', ref: 'Rosé' }), en)).toBe('“Rosé” was not found.');
    expect(errorMessage(new ApiError(403, 'forbidden', { required: 'admin' }), en)).toBe('This needs the role “Admin”.');
    expect(errorMessage(new ApiError(403, 'forbidden', { required: 'admin' }), lookup('de'))).toBe('Dafür ist die Rolle „Administrator“ nötig.');
  });

  it('points at the first invalid field, using a label when the screen gives one', () => {
    const error = new ApiError(400, 'validation', [{ path: 'bufferPercent', code: 'too_big', message: 'Too big' }]);
    expect(errorMessage(error, en)).toBe('The input is invalid: bufferPercent.');
    expect(errorMessage(error, en, { fields: { bufferPercent: 'Buffer' } })).toBe('The input is invalid: Buffer.');
    expect(errorMessage(new ApiError(400, 'validation', []), en)).toBe(messages.en.errors.validation);
  });
});
