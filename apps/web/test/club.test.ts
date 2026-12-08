import { flushPromises } from '@vue/test-utils';
import type { Pinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { RouterView } from 'vue-router';
import UiConfirmDialog from '../src/components/ui/UiConfirmDialog.vue';
import { useClubStore } from '../src/stores/club.js';
import { useToastsStore } from '../src/stores/toasts.js';
import { jsonResponse, mountWithApp, stubFetch } from './helpers.js';

const mounted: { unmount: () => void }[] = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const club = {
  id: 'c1', name: 'Musikverein Beispielstadt', shortName: 'MV Beispielstadt', legalName: 'Musikverein Beispielstadt e. V.', logoAssetId: null,
  ordererName: 'Erika Muster', ordererPhone: '0123', ordererEmail: 'erika@example.org', orderNumberPrefix: 'BE', standardNote: null, timezone: 'Europe/Berlin', defaultLocale: 'de',
};
const entry = (id: number, extra: Record<string, unknown> = {}) => ({
  id, createdAt: '2026-12-01T10:00:00.000Z', userId: 'u1', username: 'erika', channel: 'web', clientId: null, action: 'user.create', entityId: null, details: null, ...extra,
});

interface Call {
  method: string;
  url: string;
  body: unknown;
}
function api(options: { audit?: (url: string) => unknown; fail?: Record<string, { status: number; error: string }> } = {}) {
  const calls: Call[] = [];
  let current: Record<string, unknown> = club;
  stubFetch(async (url, init) => {
    const method = init.method ?? 'GET';
    if (method === 'GET') {
      if (url === '/api/club') return { club: current };
      if (url.startsWith('/api/audit')) return options.audit?.(url) ?? { entries: [], next: null };
      return jsonResponse({ error: 'notFound' }, 404);
    }
    calls.push({ method, url, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    const failure = options.fail?.[`${method} ${url}`];
    if (failure) return jsonResponse({ error: failure.error }, failure.status);
    if (method === 'PATCH') current = { ...current, ...(calls.at(-1)!.body as object) };
    if (url === '/api/club/logo' && method === 'PUT') current = { ...current, logoAssetId: 'asset1' };
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return { club: current };
  });
  return calls;
}

async function mountClub() {
  const view = defineComponent({ render: () => [h(RouterView), h(UiConfirmDialog)] });
  const result = await mountWithApp(view, { user: { role: 'admin' }, locale: 'en', route: '/club', attach: true });
  mounted.push(result.wrapper);
  return result;
}
const toasts = (pinia: Pinia) => useToastsStore(pinia).items.map((toast) => toast.text);

function control<T extends HTMLElement>(label: string): T {
  const el = [...document.querySelectorAll('label')].find((l) => l.textContent?.replace(/\s*\*$/, '').trim() === label);
  if (!el) throw new Error(`no field "${label}"`);
  return document.getElementById(el.htmlFor) as T;
}
async function fill(label: string, value: string) {
  const el = control<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(label);
  el.value = value;
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  await flushPromises();
}
async function click(text: string) {
  const el = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`no button "${text}"`);
  el.click();
  await flushPromises();
}
async function chooseFile(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await flushPromises();
}

describe('club settings', () => {
  it('fills the form from the club and starts with nothing to save', async () => {
    api();
    await mountClub();
    expect(control<HTMLInputElement>('Club name').value).toBe('Musikverein Beispielstadt');
    expect(control<HTMLInputElement>('Order number prefix').value).toBe('BE');
    expect(control<HTMLSelectElement>('Time zone').value).toBe('Europe/Berlin');
    expect(([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the default standard note as placeholder', async () => {
    api();
    await mountClub();
    expect(control<HTMLTextAreaElement>('Standard note').placeholder).toBe('Unopened crates will be returned.');
  });

  it('offers the IANA time zones', async () => {
    api();
    await mountClub();
    const zones = [...control<HTMLSelectElement>('Time zone').options].map((o) => o.value);
    expect(zones).toContain('Europe/Berlin');
    expect(zones).toContain('America/New_York');
  });

  it('saves changes, clearing optional fields with null', async () => {
    const calls = api();
    const { pinia } = await mountClub();
    await fill('Short name', 'MV');
    await fill('Legal name', '');
    await fill('Standard note', ' Bitte Pfand beachten. ');
    await fill('Time zone', 'Europe/Vienna');
    await fill('Default language', 'en');
    await click('Save');
    expect(calls).toEqual([
      {
        method: 'PATCH',
        url: '/api/club',
        body: {
          name: 'Musikverein Beispielstadt', shortName: 'MV', legalName: null, ordererName: 'Erika Muster', ordererPhone: '0123', ordererEmail: 'erika@example.org',
          orderNumberPrefix: 'BE', standardNote: 'Bitte Pfand beachten.', timezone: 'Europe/Vienna', defaultLocale: 'en',
        },
      },
    ]);
    expect(toasts(pinia)).toEqual(['Club settings saved.']);
    expect(useClubStore(pinia).club?.shortName).toBe('MV');
  });

  it('requires the names and a prefix before sending', async () => {
    const calls = api();
    await mountClub();
    await fill('Club name', '');
    await fill('Order number prefix', '');
    await click('Save');
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('Please fill this in.');
  });

  it('shows the example order number for the prefix', async () => {
    api();
    await mountClub();
    await fill('Order number prefix', 'KV');
    expect(document.body.textContent).toContain('Order numbers look like KV-20261211.');
  });

  it('names the invalid field when the server rejects the input', async () => {
    api({ fail: { 'PATCH /api/club': { status: 400, error: 'validation' } } });
    await mountClub();
    await fill('Short name', 'MV');
    await click('Save');
    expect(document.body.textContent).toContain('The input is invalid.');
  });
});

describe('logo', () => {
  it('rejects a file over 1 MB without uploading it', async () => {
    const calls = api();
    await mountClub();
    await chooseFile(new File([new Uint8Array(1024 * 1024 + 1)], 'big.png', { type: 'image/png' }));
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('The image is too large (1 MB at most).');
  });

  it('rejects other file types', async () => {
    const calls = api();
    await mountClub();
    await chooseFile(new File(['%PDF'], 'logo.pdf', { type: 'application/pdf' }));
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('Please choose a PNG, JPEG, WebP or SVG image.');
  });

  it('shows the message when the server says the image is too large', async () => {
    api({ fail: { 'PUT /api/club/logo': { status: 400, error: 'imageTooLarge' } } });
    await mountClub();
    await chooseFile(new File(['x'], 'logo.png', { type: 'image/png' }));
    expect(document.body.textContent).toContain('The image is too large (1 MB at most).');
  });

  it('uploads the file as the request body and shows a preview', async () => {
    const calls = api();
    const { pinia } = await mountClub();
    const file = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' });
    await chooseFile(file);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'PUT', url: '/api/club/logo', body: file });
    expect(document.querySelector('img')?.getAttribute('src')).toBe('/api/assets/asset1');
    expect(toasts(pinia)).toEqual(['Logo saved.']);
  });

  it('removes the logo after confirmation', async () => {
    const calls = api();
    await mountClub();
    await chooseFile(new File(['x'], 'logo.png', { type: 'image/png' }));
    await click('Remove logo');
    expect(document.body.textContent).toContain('Remove the logo?');
    const confirm = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent?.trim() === 'Remove') as HTMLElement;
    confirm.click();
    await flushPromises();
    expect(calls.at(-1)).toEqual({ method: 'DELETE', url: '/api/club/logo', body: undefined });
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('audit log', () => {
  it('shows entries with channel, client and a readable action', async () => {
    api({
      audit: () => ({ entries: [entry(2, { channel: 'mcp', clientId: 'claude-desktop', action: 'edition.update' }), entry(1, { username: null, action: 'something.new' })], next: null }),
    });
    await mountClub();
    const rows = [...document.querySelectorAll('table')].at(-1)!.querySelectorAll('tbody tr');
    expect(rows[0]!.textContent).toContain('Edition changed');
    expect(rows[0]!.textContent).toContain('Claude');
    expect(rows[0]!.textContent).toContain('claude-desktop');
    expect(rows[0]!.textContent).toContain('erika');
    // Unknown user and unknown action still render
    expect(rows[1]!.textContent).toContain('unknown');
    expect(rows[1]!.textContent).toContain('something.new');
  });

  it('loads older entries on demand and stops at the end', async () => {
    const urls: string[] = [];
    api({
      audit: (url) => {
        urls.push(url);
        return url.includes('before=') ? { entries: [entry(1, { action: 'club.update' })], next: null } : { entries: [entry(3), entry(2)], next: 2 };
      },
    });
    await mountClub();
    const rowCount = () => [...document.querySelectorAll('table')].at(-1)!.querySelectorAll('tbody tr').length;
    expect(rowCount()).toBe(2);
    await click('Load older entries');
    expect(urls).toEqual(['/api/audit?limit=20', '/api/audit?limit=20&before=2']);
    expect(rowCount()).toBe(3);
    expect([...document.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Load older entries')).toBe(false);
  });

  it('says so when nothing was changed yet', async () => {
    api();
    await mountClub();
    expect(document.body.textContent).toContain('Nothing has been changed yet.');
  });
});
