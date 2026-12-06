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
