import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { RouterView } from 'vue-router';
import UiConfirmDialog from '../src/components/ui/UiConfirmDialog.vue';
import { useToastsStore } from '../src/stores/toasts.js';
import { jsonResponse, mountWithApp, stubFetch } from './helpers.js';

// The edition page belongs to another screen; navigation only needs something to render
vi.mock('../src/views/EditionView.vue', () => ({ default: { render: () => null } }));

const mounted: { unmount: () => void }[] = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const edition = (id: string, year: number, status = 'ordered', eventDate: string | null = `${year}-12-11`) => ({ editionId: id, event: 'Weihnachtsfeier', year, eventDate, status, orderNumber: `BE-${year}1201`, version: 1 });
const events = [
  {
    id: 'e1', name: 'Weihnachtsfeier', referenceEvent: null, referenceEventId: null, defaultSupplier: 'Getränke Muster', defaultSupplierId: 's1', defaultLocation: 'Vereinsheim',
    defaultInvoiceRecipient: 'MV Beispielstadt', defaultContactName: 'Erika', defaultContactPhone: '0123', defaultHandover: 'delivery', active: true,
    editions: [edition('d3', 2026, 'draft'), edition('d2', 2025, 'settled')],
  },
  {
    id: 'e2', name: 'Sommerfest', referenceEvent: 'Weihnachtsfeier', referenceEventId: 'e1', defaultSupplier: null, defaultSupplierId: null, defaultLocation: null,
    defaultInvoiceRecipient: null, defaultContactName: null, defaultContactPhone: null, defaultHandover: 'pickup', active: false, editions: [],
  },
];
const suppliers = [{ id: 's1', name: 'Getränke Muster', contactPerson: null, phone: null, email: null, address: null }];

interface Call {
  method: string;
  url: string;
  body: unknown;
}
function api(fail: Record<string, { status: number; error: string }> = {}) {
  const calls: Call[] = [];
  stubFetch(async (url, init) => {
    const method = init.method ?? 'GET';
    if (method === 'GET') {
      if (url.startsWith('/api/events?')) return { events };
      const one = /^\/api\/events\/(\w+)$/.exec(url);
      if (one) return { event: events.find((e) => e.id === one[1]) };
      if (url === '/api/categories') return { categories: [] };
      if (url === '/api/varieties') return { varieties: [] };
      if (url.startsWith('/api/articles')) return { articles: [] };
      if (url === '/api/suppliers') return { suppliers };
      return jsonResponse({ error: 'notFound' }, 404);
    }
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ method, url, body });
    const failure = fail[`${method} ${url}`];
    if (failure) return jsonResponse({ error: failure.error }, failure.status);
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url === '/api/editions') return jsonResponse({ ...edition('d4', 2027, 'draft', null) }, 201);
    return jsonResponse({ event: { ...events[0], id: 'e9', name: 'Neu' } }, 201);
  });
  return calls;
}

// The real route renders the page, so leave guards and navigation work as in the app
const Harness = defineComponent({ render: () => [h(RouterView), h(UiConfirmDialog)] });
async function mountView(route: string, role: 'viewer' | 'editor' | 'admin' = 'admin') {
  const result = await mountWithApp(Harness, { user: { role }, locale: 'en', route, attach: true });
  mounted.push(result.wrapper);
  return result;
}

function control<T extends HTMLElement>(label: string): T {
  const scope = document.querySelector('[role="dialog"]') ?? document;
  const el = [...scope.querySelectorAll('label')].find((l) => l.textContent?.replace(/\s*\*$/, '').trim() === label);
  if (!el) throw new Error(`no field "${label}"`);
  return document.getElementById(el.htmlFor) as T;
}
async function fill(label: string, value: string) {
  const el = control<HTMLInputElement | HTMLSelectElement>(label);
  el.value = value;
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  await flushPromises();
}
async function click(text: string) {
  const el = [...document.querySelectorAll('button, a')].find((b) => b.textContent?.trim() === text) as HTMLElement | undefined;
  if (!el) throw new Error(`no button "${text}"`);
  el.click();
  await flushPromises();
}

describe('events list', () => {
  it('shows defaults, edition counts and years, and links to the event', async () => {
    api();
    const { wrapper } = await mountView('/events');
    const rows = wrapper.findAll('tbody tr').map((row) => row.text());
    expect(rows[0]).toContain('Sommerfest');
    expect(rows[0]).toContain('Weihnachtsfeier');
    expect(rows[0]).toContain('Inactive');
    expect(rows[1]).toContain('Vereinsheim');
    expect(rows[1]).toContain('Getränke Muster');
    expect(rows[1]).toContain('2 editions');
    expect(rows[1]).toContain('2026, 2025');
    expect(wrapper.find('a[href="/events/e1"]').text()).toBe('Weihnachtsfeier');
  });

  it('creates an event and opens its page', async () => {
    const calls = api();
    const { router } = await mountView('/events');
    await click('New event');
    await fill('Name', 'Neu');
    await fill('Default handover', 'pickup');
    await click('Create');
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: '/api/events',
      body: { name: 'Neu', defaultHandover: 'pickup', defaultSupplierId: null, referenceEventId: null, defaultLocation: null, active: true },
    });
    // The page is a lazy chunk: navigation finishes a moment after the click
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/events/e9'));
  });

  it('hides creation from viewers', async () => {
    api();
    const { wrapper } = await mountView('/events', 'viewer');
    expect(wrapper.text()).toContain('Sommerfest');
    expect(wrapper.findAll('button').map((b) => b.text())).not.toContain('New event');
  });
});

describe('event page', () => {
  it('offers every other event as reference and saves the choice', async () => {
    const calls = api();
    await mountView('/events/e1');
    const select = control<HTMLSelectElement>('Reference event');
    expect([...select.options].map((o) => o.textContent)).toEqual(['None', 'Sommerfest']);
    await fill('Reference event', 'e2');
    await click('Save');
    expect(calls[0]).toMatchObject({ method: 'PATCH', url: '/api/events/e1', body: { name: 'Weihnachtsfeier', referenceEventId: 'e2', defaultSupplierId: 's1', defaultHandover: 'delivery' } });
    expect(useToastsStore().items.map((t) => t.text)).toContain('Event saved.');
  });

  it('shows a reference cycle under the reference field and keeps the input', async () => {
    api({ 'PATCH /api/events/e1': { status: 400, error: 'referenceCycle' } });
    await mountView('/events/e1');
    await fill('Reference event', 'e2');
    await click('Save');
    expect(document.body.textContent).toContain('The reference events form a cycle.');
    expect(control<HTMLSelectElement>('Reference event').value).toBe('e2');
  });

  it('lists the editions with status and links to them', async () => {
    api();
    const { wrapper } = await mountView('/events/e1');
    const rows = wrapper.findAll('tbody tr').map((row) => row.text());
    expect(rows[0]).toContain('2026');
    expect(rows[0]).toContain('Draft');
    expect(rows[1]).toContain('Settled');
    expect(wrapper.find('a[href="/editions/d3"]').text()).toBe('2026');
  });

  it('creates a new edition for the next year and goes to its page', async () => {
    const calls = api();
    const { router } = await mountView('/events/e1');
    await click('New edition');
    expect(control<HTMLInputElement>('Year').value).toBe('2027');
    await fill('Event date', '2027-12-10');
    await click('Create edition');
    expect(calls).toEqual([{ method: 'POST', url: '/api/editions', body: { eventId: 'e1', year: 2027, eventDate: '2027-12-10' } }]);
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/editions/d4'));
  });

  it('takes the year from the picked date', async () => {
    api();
    await mountView('/events/e1');
    await click('New edition');
    await fill('Event date', '2030-05-01');
    expect(control<HTMLInputElement>('Year').value).toBe('2030');
  });

  it('reports an edition that already exists inside the dialog', async () => {
    api({ 'POST /api/editions': { status: 409, error: 'editionExists' } });
    const { router } = await mountView('/events/e1');
    await click('New edition');
    await click('Create edition');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('This event already has an edition for that year.');
    expect(router.currentRoute.value.fullPath).toBe('/events/e1');
  });

  it('deletes the event (admin) and returns to the list', async () => {
    const calls = api();
    const { router } = await mountView('/events/e2');
    await click('Delete');
    expect(document.body.textContent).toContain('Delete event “Sommerfest”?');
    // The confirm button is the second "Delete" on screen
    const confirm = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent?.trim() === 'Delete') as HTMLElement;
    confirm.click();
    await flushPromises();
    expect(calls).toEqual([{ method: 'DELETE', url: '/api/events/e2', body: undefined }]);
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('events'));
  });

  it('is read-only for viewers', async () => {
    api();
    const { wrapper } = await mountView('/events/e1', 'viewer');
    expect(wrapper.find('fieldset').attributes('disabled')).toBeDefined();
    const buttons = wrapper.findAll('button').map((b) => b.text());
    expect(buttons).not.toContain('Save');
    expect(buttons).not.toContain('New edition');
    expect(buttons).not.toContain('Delete');
  });

  it('does not offer deletion to editors', async () => {
    api();
    const { wrapper } = await mountView('/events/e1', 'editor');
    const buttons = wrapper.findAll('button').map((b) => b.text());
    expect(buttons).toContain('New edition');
    expect(buttons).not.toContain('Delete');
  });
});
