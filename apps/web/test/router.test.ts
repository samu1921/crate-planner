import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from '../src/router.js';
import { useAuthStore } from '../src/stores/auth.js';
import { editor, stubFetch } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

/** A router with its own store, answering `/api/auth/me` with the given user */
async function routerFor(user: unknown) {
  stubFetch({ 'GET /api/auth/me': { user } });
  setActivePinia(createPinia());
  return createAppRouter(createMemoryHistory());
}

describe('router guards', () => {
  it('sends a signed-out visitor to the login page and remembers where they wanted to go', async () => {
    const router = await routerFor(null);
    await router.push('/editions/abc/invoice?x=1');
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/editions/abc/invoice?x=1');
  });

  it('keeps a signed-in user away from the login page', async () => {
    const router = await routerFor(editor);
    await router.push('/login');
    expect(router.currentRoute.value.name).toBe('dashboard');
  });

  it.each(['/users', '/club'])('keeps viewers and editors out of %s, lets admins in', async (path) => {
    for (const role of ['viewer', 'editor'] as const) {
      const router = await routerFor({ ...editor, role });
      await router.push(path);
      expect(router.currentRoute.value.name, role).toBe('dashboard');
    }
    const router = await routerFor({ ...editor, role: 'admin' });
    await router.push(path);
    expect(router.currentRoute.value.path).toBe(path);
  });

  it('opens the screens every role may read', async () => {
    const router = await routerFor({ ...editor, role: 'viewer' });
    for (const [path, name] of [['/', 'dashboard'], ['/events', 'events'], ['/assortment', 'assortment'], ['/editions/e1', 'edition'], ['/editions/e1/invoice', 'invoice'], ['/events/v1', 'event'], ['/account', 'account']] as const) {
      await router.push(path);
      expect(router.currentRoute.value.name, path).toBe(name);
    }
  });

  it('accepts the four assortment tabs and sends any other tab to the default one', async () => {
    const router = await routerFor(editor);
    for (const tab of ['categories', 'varieties', 'articles', 'suppliers']) {
      await router.push(`/assortment/${tab}`);
      expect(router.currentRoute.value.params.tab).toBe(tab);
    }
    await router.push('/assortment/nonsense');
    expect(router.currentRoute.value.fullPath).toBe('/assortment');
  });

  it('shows the not-found page for an unknown address, after the login check', async () => {
    const router = await routerFor(editor);
    await router.push('/does/not/exist');
    expect(router.currentRoute.value.name).toBe('notFound');
    const signedOut = await routerFor(null);
    await signedOut.push('/does/not/exist');
    expect(signedOut.currentRoute.value.name).toBe('login');
  });

  it('asks the session only once', async () => {
    stubFetch({ 'GET /api/auth/me': { user: editor } });
    setActivePinia(createPinia());
    const router = createAppRouter(createMemoryHistory());
    await router.push('/');
    await router.push('/events');
    await flushPromises();
    expect(useAuthStore().checked).toBe(true);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });
});
