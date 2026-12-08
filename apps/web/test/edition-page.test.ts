import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, pendingConfirm } from '../src/composables/useConfirm.js';
import EditionView from '../src/views/EditionView.vue';
import { button, edition, sent, settle, stubApi } from './edition.fixtures.js';
import { jsonResponse, mountWithApp } from './helpers.js';

const saveBlob = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/download.js', () => ({ saveBlob }));

afterEach(() => {
  vi.unstubAllGlobals();
  saveBlob.mockReset();
});

const open = (user?: { role: 'viewer' | 'editor' | 'admin' }) => mountWithApp(EditionView, { locale: 'en', route: '/editions/e1', ...(user && { user }) });
const header = (wrapper: Awaited<ReturnType<typeof open>>['wrapper']) => wrapper.find('header');

describe('edition page', () => {
  it('moves a draft to ordered after confirming, with the version it saw', async () => {
    let served = edition();
    const api = stubApi({
      'GET /api/editions/e1': () => served,
      'PATCH /api/editions/e1': () => (served = edition({ status: 'ordered', version: 4, orderNumber: 'AB-20261208' })),
    });
    const { wrapper } = await open();
    await settle();

    await button(header(wrapper), 'Mark as ordered')!.trigger('click');
    expect(pendingConfirm.value?.title).toBe('Mark as ordered?');
    answerConfirm(true);
    await settle();

    expect(sent(api, 'PATCH /api/editions/e1')).toEqual([{ expectedVersion: 3, status: 'ordered' }]);
    expect(header(wrapper).text()).toContain('Ordered');
    expect(header(wrapper).text()).toContain('Order AB-20261208');
    expect(button(header(wrapper), 'Mark as delivered')).toBeDefined();
  });

  it('does nothing when the confirmation is declined', async () => {
    const api = stubApi({ 'GET /api/editions/e1': edition() });
    const { wrapper } = await open();
    await settle();
    await button(header(wrapper), 'Mark as ordered')!.trigger('click');
    answerConfirm(false);
    await settle();
    expect(sent(api, 'PATCH /api/editions/e1')).toEqual([]);
  });

  it('settles only through the invoice: a delivered edition links there', async () => {
    stubApi({ 'GET /api/editions/e1': edition({ status: 'delivered' }) });
    const { wrapper } = await open();
    await settle();
    expect(button(header(wrapper), 'Mark as')).toBeUndefined();
    expect(button(header(wrapper), 'Settle with invoice')?.attributes('href')).toBe('/editions/e1/invoice');
  });

  it('downloads the PDF in the chosen language', async () => {
    const api = stubApi({
      'GET /api/editions/e1': edition(),
      'GET /api/editions/e1/pdf?locale=de': () => new Response(new Blob(['%PDF']), { headers: { 'content-disposition': 'attachment; filename="Bestellung.pdf"' } }),
    });
    const { wrapper } = await open();
    await settle();

    expect(header(wrapper).find('select').element).toHaveProperty('value', 'en');
    await header(wrapper).find('select').setValue('de');
    await button(header(wrapper), 'Order PDF')!.trigger('click');
    await settle();

    expect(api.mock.calls.some(([url]) => url === '/api/editions/e1/pdf?locale=de')).toBe(true);
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'Bestellung.pdf');
  });

  it('deletes a draft for admins only', async () => {
    const api = stubApi({ 'GET /api/editions/e1': edition(), 'DELETE /api/editions/e1': () => new Response(null, { status: 204 }) });
    const editorView = await open();
    await settle();
    expect(button(header(editorView.wrapper), 'Delete')).toBeUndefined();
    editorView.wrapper.unmount();

    const { wrapper, router } = await open({ role: 'admin' });
    await settle();
    await button(header(wrapper), 'Delete')!.trigger('click');
    answerConfirm(true);
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('dashboard'));
    expect(sent(api, 'DELETE /api/editions/e1')).toHaveLength(1);
  });

  it('shows the invoice state with a link to the review page', async () => {
    stubApi({ 'GET /api/editions/e1': edition({ status: 'delivered', invoice: { invoiceId: 'i1', status: 'pending_review', canApply: false } }) });
    const { wrapper } = await open();
    await settle();
    const card = wrapper.findAll('section').find((s) => s.find('h2').text() === 'Invoice')!;
    expect(card.text()).toContain('To review');
    expect(card.text()).toContain('needs a review');
    expect(button(card, 'Review invoice')?.attributes('href')).toBe('/editions/e1/invoice');
  });

  it('gives viewers no action but the PDF, and a missing edition a clear message', async () => {
    stubApi({ 'GET /api/editions/e1': edition() });
    const viewer = await open({ role: 'viewer' });
    await settle();
    expect(header(viewer.wrapper).findAll('button').map((b) => b.text())).toEqual(['Order PDF']);
    viewer.wrapper.unmount();

    stubApi({ 'GET /api/editions/e1': () => jsonResponse({ error: 'notFound' }, 404) });
    const missing = await open();
    await settle();
    expect(missing.wrapper.text()).toContain('This edition does not exist (any more).');
  });
});
