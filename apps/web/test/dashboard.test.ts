import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DashboardView from '../src/views/DashboardView.vue';
import { edition, settle, sent, stubApi } from './edition.fixtures.js';
import { jsonResponse, mountWithApp } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const item = (id: string, event: string, year: number, status: string, eventDate: string | null, extra: Record<string, unknown> = {}) => ({
  editionId: id, event, year, eventDate, status, orderNumber: null, version: 1, eventId: `ev-${event}`, supplierId: 's1', headcount: null, handover: 'delivery', handoverAt: null, location: null,
  orderDate: null, lineCount: 3, invoiceStatus: null, ...extra,
});

const listing = {
  editions: [
    item('old', 'Weihnachtsfeier', 2025, 'settled', '2025-12-12', { invoiceStatus: 'applied', lineCount: 9 }),
    item('later', 'Weihnachtsfeier', 2026, 'draft', '2026-12-11', { handoverAt: '2026-12-10T16:00' }),
    item('sooner', 'Herbstkonzert', 2099, 'ordered', '2099-11-14', { orderNumber: 'AB-20991101', invoiceStatus: 'pending_review' }),
    item('undated', 'Sommerfest', 2099, 'draft', null),
  ],
};

describe('dashboard', () => {
  it('shows open editions by event date and keeps settled ones in a collapsed section', async () => {
    const api = stubApi({ 'GET /api/editions': listing });
    const { wrapper } = await mountWithApp(DashboardView, { locale: 'en' });
    await settle();

    const open = wrapper.findAll('article').map((card) => card.find('h3').text());
    expect(open.slice(0, 4)).toEqual(['Weihnachtsfeier 2026', 'Herbstkonzert 2099', 'Sommerfest 2099', 'Weihnachtsfeier 2025']);

    const cards = wrapper.findAll('article');
    expect(cards[1]!.text()).toContain('AB-20991101');
    expect(cards[1]!.text()).toContain('Invoice: To review');
    expect(cards[1]!.text()).toContain('Ordered');
    expect(cards[2]!.text()).toContain('no date yet');
    // The handover comes with the list: no per-edition requests
    expect(api.mock.calls.filter(([url]) => String(url).startsWith('/api/editions/'))).toEqual([]);
    expect(cards[0]!.text()).toContain('Delivery');
    expect(cards[0]!.text()).toContain('16:00');

    const details = wrapper.find('details.settled');
    expect(details.attributes('open')).toBeUndefined();
    expect(details.find('summary').text()).toBe('1 settled edition');
    expect(details.find('h3').text()).toBe('Weihnachtsfeier 2025');
  });

  it('creates an edition: event, suggested year and date go to the API, then the edition opens', async () => {
    const api = stubApi({
      'GET /api/editions': listing,
      'GET /api/events': {
        events: [
          { id: 'ev1', name: 'Weihnachtsfeier', active: true, editions: [{ year: 2025 }, { year: 2024 }] },
          { id: 'ev2', name: 'Sommerfest', active: true, editions: [] },
        ],
      },
      'POST /api/editions': () => jsonResponse(edition({ editionId: 'new-1' }), 201),
    });
    const { wrapper, router } = await mountWithApp(DashboardView, { locale: 'en', attach: true });
    await settle();

    await wrapper.findAll('button').find((b) => b.text().includes('New edition'))!.trigger('click');
    await settle();
    const dialog = document.body.querySelector('[role="dialog"]')!;
    const select = dialog.querySelector('select')!;
    select.value = 'ev1';
    select.dispatchEvent(new Event('change'));
    await flushPromises();

    const [year, date] = dialog.querySelectorAll('input');
    expect((year as HTMLInputElement).value).toBe('2026');
    (date as HTMLInputElement).value = '2026-12-11';
    date!.dispatchEvent(new Event('input'));
    (dialog.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await settle();

    expect(sent(api, 'POST /api/editions')).toEqual([{ eventId: 'ev1', year: 2026, eventDate: '2026-12-11' }]);
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/editions/new-1'));
    wrapper.unmount();
  });

  it('points to the existing edition when the year is taken', async () => {
    stubApi({
      'GET /api/editions': listing,
      'GET /api/events': { events: [{ id: 'ev1', name: 'Weihnachtsfeier', active: true, editions: [{ year: 2025 }] }] },
      'POST /api/editions': () => jsonResponse({ error: 'editionExists', details: { editionId: 'e9' } }, 409),
    });
    const { wrapper } = await mountWithApp(DashboardView, { locale: 'en', attach: true });
    await settle();
    await wrapper.findAll('button').find((b) => b.text().includes('New edition'))!.trigger('click');
    await settle();
    (document.body.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await settle();

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('This event already has an edition for that year.');
    expect(dialog.querySelector('a')?.getAttribute('href')).toBe('/editions/e9');
    wrapper.unmount();
  });

  it('guides to the events when nothing exists, and offers viewers no create action', async () => {
    stubApi({ 'GET /api/editions': { editions: [] } });
    const editorView = await mountWithApp(DashboardView, { locale: 'en' });
    await settle();
    expect(editorView.wrapper.text()).toContain('No editions yet');
    expect(editorView.wrapper.find('a[href="/events"]').text()).toBe('Go to events');
    editorView.wrapper.unmount();

    const viewerView = await mountWithApp(DashboardView, { locale: 'en', user: { role: 'viewer' } });
    await settle();
    expect(viewerView.wrapper.text()).toContain('Nothing has been planned yet.');
    expect(viewerView.wrapper.findAll('button')).toHaveLength(0);
  });

  it('formats the same dashboard in German', async () => {
    stubApi({ 'GET /api/editions': listing });
    const { wrapper } = await mountWithApp(DashboardView, { locale: 'de' });
    await settle();
    expect(wrapper.text()).toContain('Offene Termine');
    expect(wrapper.text()).toContain('14.11.2099');
    expect(wrapper.find('details.settled summary').text()).toBe('1 abgerechneter Termin');
  });
});
