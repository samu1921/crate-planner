import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConnectedApps from '../src/components/ConnectedApps.vue';
import { i18n, setLocale } from '../src/i18n.js';
import { createAppRouter } from '../src/router.js';
import ConnectView from '../src/views/ConnectView.vue';

const user = { id: '1', username: 'erika', role: 'editor', locale: 'de', club: { id: 'c', shortName: 'MV Beispielstadt' } };
const consent = {
  client: { name: 'Claude', uri: 'https://claude.ai', redirectHost: 'claude.ai' },
  scopes: ['club:read', 'club:write'],
  grantable: ['club:read', 'club:write'],
  previouslyGranted: false,
  user: { username: 'erika', role: 'editor', club: 'MV Beispielstadt' },
};

type Handler = (method: string, url: string, body?: unknown) => { status: number; body?: unknown };
const calls: { method: string; url: string; body?: unknown }[] = [];

function stubApi(handler: Handler) {
  calls.length = 0;
  // The session's own language wins over the browser's, so the test user speaks whatever the test selected
  const me = { ...user, locale: i18n.global.locale.value };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method: init.method ?? 'GET', url, body });
      if (url === '/api/auth/me') return new Response(JSON.stringify({ user: me }), { status: 200 });
      const result = handler(init.method ?? 'GET', url, body);
      return new Response(result.body === undefined ? null : JSON.stringify(result.body), { status: result.status });
    }),
  );
}

async function renderConnect() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createAppRouter();
  await router.push('/connect/abc');
  await router.isReady();
  const wrapper = mount(ConnectView, { global: { plugins: [pinia, i18n, router] } });
  await flushPromises();
  return wrapper;
}

beforeEach(() => setLocale('en'));
afterEach(() => vi.unstubAllGlobals());

describe('ConnectView', () => {
  it('shows who asks, what for, and who is signing in', async () => {
    stubApi(() => ({ status: 200, body: consent }));
    const wrapper = await renderConnect();
    expect(wrapper.text()).toContain('Claude would like to access the drink orders of MV Beispielstadt.');
    expect(wrapper.text()).toContain('view events, assortment, orders and invoices');
    expect(wrapper.text()).toContain('change orders, invoices and master data');
    expect(wrapper.text()).toContain('erika');
    expect(wrapper.text()).toContain('claude.ai');
    expect(wrapper.find('a[href="https://claude.ai"]').attributes('rel')).toContain('noopener');
  });

  it('renders in German as well', async () => {
    setLocale('de');
    stubApi(() => ({ status: 200, body: consent }));
    const wrapper = await renderConnect();
    expect(wrapper.text()).toContain('Zugriff erlauben');
    expect(wrapper.text()).toContain('Ablehnen');
  });

  it('approving posts the decision and follows the redirect from the server', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    stubApi((method) => (method === 'POST' ? { status: 200, body: { redirectTo: 'https://claude.ai/api/mcp/auth_callback?code=c&state=s&iss=i' } } : { status: 200, body: consent }));
    const wrapper = await renderConnect();
    await wrapper.findAll('button').find((b) => b.text() === 'Allow access')!.trigger('click');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', url: '/api/oauth/requests/abc', body: { approve: true } });
    expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=c&state=s&iss=i');
    expect(wrapper.text()).toContain('Redirecting');
  });

  it('denying posts approve=false', async () => {
    vi.stubGlobal('location', { assign: vi.fn() });
    stubApi((method) => (method === 'POST' ? { status: 200, body: { redirectTo: 'https://claude.ai/cb?error=access_denied' } } : { status: 200, body: consent }));
    const wrapper = await renderConnect();
    await wrapper.findAll('button').find((b) => b.text() === 'Deny')!.trigger('click');
    await flushPromises();
    expect(calls.at(-1)?.body).toEqual({ approve: false });
  });

  it('tells a viewer that the app can only read, and blocks approval when nothing can be granted', async () => {
    stubApi(() => ({ status: 200, body: { ...consent, grantable: ['club:read'], user: { ...consent.user, role: 'viewer' } } }));
    expect((await renderConnect()).text()).toContain('this app can only read');

    stubApi(() => ({ status: 200, body: { ...consent, scopes: ['club:write'], grantable: [] } }));
    const wrapper = await renderConnect();
    expect(wrapper.text()).toContain('does not allow any of the requested permissions');
    expect(wrapper.findAll('button').find((b) => b.text() === 'Allow access')!.attributes('disabled')).toBeDefined();
  });

  it('mentions a remembered connection but still asks', async () => {
    stubApi(() => ({ status: 200, body: { ...consent, previouslyGranted: true } }));
    const wrapper = await renderConnect();
    expect(wrapper.text()).toContain('approved this app before');
    expect(wrapper.findAll('button').find((b) => b.text() === 'Allow access')!.attributes('disabled')).toBeUndefined();
  });

  it('does not link a client website that is not https', async () => {
    stubApi(() => ({ status: 200, body: { ...consent, client: { ...consent.client, uri: 'javascript:alert(1)' } } }));
    expect((await renderConnect()).find('a[href^="javascript"]').exists()).toBe(false);
  });

  it('shows the expired state for an unknown or expired request', async () => {
    stubApi(() => ({ status: 404, body: { error: 'notFound' } }));
    const wrapper = await renderConnect();
    expect(wrapper.text()).toContain('expired or is invalid');
    expect(wrapper.findAll('button')).toHaveLength(0);
  });

  it('shows the translated error when loading fails otherwise', async () => {
    stubApi(() => ({ status: 500, body: { error: 'internal' } }));
    expect((await renderConnect()).text()).toContain('Internal error');
  });

  it('shows the expired state when the decision arrives too late', async () => {
    stubApi((method) => (method === 'POST' ? { status: 404, body: { error: 'notFound' } } : { status: 200, body: consent }));
    const wrapper = await renderConnect();
    await wrapper.findAll('button').find((b) => b.text() === 'Allow access')!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('expired or is invalid');
  });

  it('sends a visitor who is not signed in to the login, coming back to the consent page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: null }), { status: 200 })));
    setActivePinia(createPinia());
    const router = createAppRouter();
    await router.push('/connect/abc');
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/connect/abc');
  });
});

describe('ConnectedApps', () => {
  const grant = { id: 'g1', client: { name: 'Claude', uri: null }, scopes: ['club:read'], createdAt: '2026-11-01T10:00:00Z', lastUsedAt: null };

  async function render() {
    const wrapper = mount(ConnectedApps, { global: { plugins: [createPinia(), i18n] } });
    await flushPromises();
    return wrapper;
  }

  it('lists apps and asks for confirmation before disconnecting one', async () => {
    let grants = [grant];
    stubApi((method, url) => {
      if (method === 'DELETE') {
        grants = [];
        return { status: 204 };
      }
      expect(url).toBe('/api/oauth/grants');
      return { status: 200, body: { grants } };
    });
    const wrapper = await render();
    expect(wrapper.text()).toContain('Claude');
    expect(wrapper.text()).toContain('Not used yet');

    await wrapper.find('button').trigger('click');
    expect(wrapper.text()).toContain('End access for Claude?');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    await wrapper.findAll('button').find((b) => b.text() === 'Cancel')!.trigger('click');
    expect(wrapper.text()).not.toContain('End access for Claude?');

    await wrapper.find('button').trigger('click');
    await wrapper.findAll('button').find((b) => b.text() === 'Yes, disconnect')!.trigger('click');
    await flushPromises();
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/oauth/grants/g1')).toBe(true);
    expect(wrapper.text()).toContain('Claude was disconnected.');
    expect(wrapper.text()).toContain('No app is connected.');
  });

  it('shows the empty state', async () => {
    stubApi(() => ({ status: 200, body: { grants: [] } }));
    expect((await render()).text()).toContain('No app is connected.');
  });
});
