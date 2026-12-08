import type { Locale } from '@crate-planner/domain';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { vi } from 'vitest';
import type { Component } from 'vue';
import { createMemoryHistory } from 'vue-router';
import { i18n, setLocale } from '../src/i18n.js';
import type { SessionUser } from '../src/lib/api/types.js';
import { createAppRouter } from '../src/router.js';
import { useAuthStore } from '../src/stores/auth.js';

export const editor: SessionUser = { id: 'u1', username: 'erika', role: 'editor', locale: 'de', club: { id: 'c1', shortName: 'MV Beispielstadt' } };

export interface MountOptions {
  /** The signed-in user (default: an editor); `null` = signed out */
  user?: Partial<SessionUser> | null;
  locale?: Locale;
  /** Route to be on when mounting (default `/`) */
  route?: string;
  props?: Record<string, unknown>;
  slots?: Record<string, string>;
  /** Attach to the document (needed for focus tests and teleported dialogs) */
  attach?: boolean;
}

/**
 * Mounts a component the way the app does: fresh Pinia, the real i18n instance, the real routes on an in-memory
 * history, and the auth store already filled (no `/api/auth/me` call). Stub `fetch` first with `stubFetch`.
 */
export async function mountWithApp(component: Component, options: MountOptions = {}) {
  setLocale(options.locale ?? 'de');
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore();
  auth.user = options.user === null ? null : { ...editor, ...options.user };
  auth.checked = true;
  const router = createAppRouter(createMemoryHistory());
  await router.push(options.route ?? '/');
  await router.isReady();
  const wrapper: VueWrapper = mount(component, {
    props: options.props ?? {},
    slots: options.slots ?? {},
    global: { plugins: [pinia, i18n, router] },
    ...(options.attach && { attachTo: document.body }),
  });
  await flushPromises();
  return { wrapper, router, pinia, auth };
}

export const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Handler = (url: string, init: RequestInit) => Response | unknown | Promise<Response | unknown>;

/**
 * Replaces `fetch`. Give a function answering by URL (return a Response, or any value to send it as JSON 200), or a
 * table `{ 'GET /api/club': body }`. Returns the mock to assert calls on. Undo with `vi.unstubAllGlobals()`.
 */
export function stubFetch(handler: Handler | Record<string, unknown>) {
  const answer: Handler = typeof handler === 'function' ? handler : (url, init) => handler[`${init.method} ${url}`] ?? jsonResponse({ error: 'notFound' }, 404);
  const mock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const result = await answer(url, init);
    return result instanceof Response ? result : jsonResponse(result);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}
