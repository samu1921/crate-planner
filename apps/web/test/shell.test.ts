import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App.vue';
import { i18n, setLocale } from '../src/i18n.js';
import { createAppRouter } from '../src/router.js';

afterEach(() => vi.unstubAllGlobals());

function stubSession(user: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user }), { status: 200 })));
}

/** A fresh store and router per render, so every test starts with an unchecked session */
async function render(path: string) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createAppRouter();
  const wrapper = mount(App, { global: { plugins: [pinia, i18n, router] } });
  await router.push(path);
  await flushPromises();
  return { wrapper, router };
}

describe('app shell', () => {
  it('sends a visitor who is not signed in to the login page, rendered from the catalog', async () => {
    stubSession(null);
    setLocale('de');
    const { wrapper, router } = await render('/users');
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/users');
    expect(wrapper.find('button[type="submit"]').text()).toBe('Anmelden');
    setLocale('en');
    await flushPromises();
    expect(wrapper.find('button[type="submit"]').text()).toBe('Sign in');
    expect(document.title).toBe('Sign in – crate-planner');
  });

  it('shows admins the users page and the account menu, and keeps non-admins out of it', async () => {
    const user = { id: '1', username: 'erika', role: 'admin', locale: 'de', club: { id: 'c', shortName: 'MV Beispielstadt' } };
    stubSession(user);
    const { wrapper: admin, router: adminRouter } = await render('/');
    expect(adminRouter.currentRoute.value.name).toBe('dashboard');
    expect(admin.find('.app-nav').text()).toContain('Benutzer');
    expect(admin.find('.user-menu-name').text()).toContain('MV Beispielstadt');
    admin.unmount();

    stubSession({ ...user, role: 'editor' });
    const { wrapper, router } = await render('/users');
    expect(router.currentRoute.value.name).toBe('dashboard');
    expect(wrapper.find('.app-nav').text()).not.toContain('Benutzer');
  });
});

describe('app shell navigation', () => {
  const admin = { id: '1', username: 'erika', role: 'admin', locale: 'de', club: { id: 'c', shortName: 'MV Beispielstadt' } };

  it('lists the sections by role and marks the current one', async () => {
    stubSession({ ...admin, role: 'editor' });
    const { wrapper, router } = await render('/events');
    const links = () => wrapper.findAll('.app-nav a').map((a) => a.text());
    expect(links()).toEqual(['Übersicht', 'Veranstaltungen', 'Sortiment']);
    expect(wrapper.find('.app-nav a[aria-current="page"]').text()).toBe('Veranstaltungen');
    // An edition page belongs to the overview
    await router.push('/editions/e1');
    await flushPromises();
    expect(wrapper.find('.app-nav a[aria-current="page"]').text()).toBe('Übersicht');
    wrapper.unmount();

    stubSession(admin);
    const adminShell = await render('/');
    expect(adminShell.wrapper.findAll('.app-nav a').map((a) => a.text())).toEqual(['Übersicht', 'Veranstaltungen', 'Sortiment', 'Benutzer', 'Verein']);
  });

  it('shows the club name next to the logo', async () => {
    stubSession(admin);
    const { wrapper } = await render('/');
    expect(wrapper.find('.brand-club').text()).toBe('MV Beispielstadt');
  });

  it('has a skip link that moves focus to the content and focuses the new page heading on navigation', async () => {
    stubSession(admin);
    const pinia = createPinia();
    setActivePinia(pinia);
    const router = createAppRouter();
    const wrapper = mount(App, { global: { plugins: [pinia, i18n, router] }, attachTo: document.body });
    await router.push('/');
    await flushPromises();
    await wrapper.find('.skip-link').trigger('click');
    expect(document.activeElement?.id).toBe('main');
    await router.push('/events');
    await flushPromises();
    expect(document.activeElement?.tagName).toBe('H1');
    wrapper.unmount();
  });

  it('shows the page-specific title in the browser tab', async () => {
    stubSession(admin);
    const { router } = await render('/events');
    expect(document.title).toBe('Veranstaltungen – crate-planner');
    await router.push('/does-not-exist');
    await flushPromises();
    expect(document.title).toBe('Seite nicht gefunden – crate-planner');
  });

  it('answers a failed lazy load with a reload prompt instead of a blank page', async () => {
    stubSession(admin);
    const { wrapper, router } = await render('/');
    router.addRoute({
      path: '/broken',
      component: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/Broken-abc.js')),
    });
    await router.push('/broken').catch(() => null);
    await flushPromises();
    expect(wrapper.find('[role="alert"]').text()).toContain('Seite konnte nicht geladen werden');
    expect(wrapper.find('[role="alert"] button').text()).toBe('Neu laden');
    // A later successful navigation clears it
    await router.push('/events');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it('sends the user to the login page when the session ends while a page is open', async () => {
    stubSession(admin);
    const { router } = await render('/events');
    stubFetch401();
    const { api } = await import('../src/lib/http.js');
    await api('GET', '/api/events').catch(() => null);
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/events');
  });
});

function stubFetch401() {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'notLoggedIn' }), { status: 401 })));
}
