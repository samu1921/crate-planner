import { flushPromises } from '@vue/test-utils';
import type { Pinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { RouterView } from 'vue-router';
import { useToastsStore } from '../src/stores/toasts.js';
import UiConfirmDialog from '../src/components/ui/UiConfirmDialog.vue';
import { jsonResponse, mountWithApp, stubFetch } from './helpers.js';

const mounted: { unmount: () => void }[] = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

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
      if (url === '/api/oauth/grants') {
        return { grants: [{ id: 'g1', client: { name: 'Claude Desktop', uri: null }, scopes: ['club:read'], createdAt: '2026-11-01T10:00:00.000Z', lastUsedAt: null }] };
      }
      return jsonResponse({ error: 'notFound' }, 404);
    }
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ method, url, body });
    const failure = fail[`${method} ${url}`];
    if (failure) return jsonResponse({ error: failure.error }, failure.status);
    if (url === '/api/auth/me') return { user: { id: 'u1', username: 'erika', role: 'editor', locale: (body as { locale: string }).locale, club: { id: 'c1', shortName: 'MV Beispielstadt' } } };
    return new Response(null, { status: 204 });
  });
  return calls;
}

const Harness = defineComponent({ render: () => [h(RouterView), h(UiConfirmDialog)] });

async function mountAccount(role: 'viewer' | 'editor' | 'admin' = 'editor', locale: 'de' | 'en' = 'en') {
  const result = await mountWithApp(Harness, { user: { role }, locale, route: '/account', attach: true });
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
  const el = control<HTMLInputElement | HTMLSelectElement>(label);
  el.value = value;
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  await flushPromises();
}
async function submitPassword() {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Change password') as HTMLElement;
  button.click();
  await flushPromises();
}

describe('account', () => {
  it('shows who is signed in', async () => {
    api();
    const { wrapper } = await mountAccount('viewer');
    expect(wrapper.text()).toContain('erika');
    expect(wrapper.text()).toContain('Viewer');
    expect(wrapper.text()).toContain('MV Beispielstadt');
  });

  it('switches the language at once, saves it and confirms in the new language', async () => {
    const calls = api();
    const { wrapper, pinia } = await mountAccount('editor', 'en');
    await fill('Display language', 'de');
    expect(calls).toEqual([{ method: 'PATCH', url: '/api/auth/me', body: { locale: 'de' } }]);
    expect(wrapper.text()).toContain('Konto');
    expect(toasts(pinia)).toEqual(['Sprache gespeichert.']);
  });

  it('keeps the connected apps', async () => {
    api();
    const { wrapper } = await mountAccount();
    expect(wrapper.text()).toContain('Claude Desktop');
  });
});

describe('password change', () => {
  it('sends current and new password, clears the form and confirms', async () => {
    const calls = api();
    const { pinia } = await mountAccount();
    await fill('Current password', 'old-password-123');
    await fill('New password', 'a-new-long-passphrase');
    await fill('Repeat new password', 'a-new-long-passphrase');
    await submitPassword();
    expect(calls).toEqual([{ method: 'POST', url: '/api/auth/password', body: { current: 'old-password-123', next: 'a-new-long-passphrase' } }]);
    expect(control<HTMLInputElement>('New password').value).toBe('');
    expect(toasts(pinia)).toEqual(['Password changed. Other devices were signed out.']);
  });

  it('does not send when the repeat differs', async () => {
    const calls = api();
    await mountAccount();
    await fill('Current password', 'old-password-123');
    await fill('New password', 'a-new-long-passphrase');
    await fill('Repeat new password', 'something different!');
    await submitPassword();
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('The two new passwords do not match.');
  });

  it('does not send a password under 12 characters', async () => {
    const calls = api();
    await mountAccount();
    await fill('Current password', 'old-password-123');
    await fill('New password', 'short');
    await submitPassword();
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('The password needs at least 12 characters.');
  });

  it('shows a wrong current password under that field', async () => {
    api({ 'POST /api/auth/password': { status: 401, error: 'invalidCredentials' } });
    await mountAccount();
    await fill('Current password', 'wrong');
    await fill('New password', 'a-new-long-passphrase');
    await fill('Repeat new password', 'a-new-long-passphrase');
    await submitPassword();
    expect(document.body.textContent).toContain('Username or password is wrong.');
    expect(control<HTMLInputElement>('New password').value).toBe('a-new-long-passphrase');
  });
});
