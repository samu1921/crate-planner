import { flushPromises } from '@vue/test-utils';
import type { Pinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import UiConfirmDialog from '../src/components/ui/UiConfirmDialog.vue';
import { useToastsStore } from '../src/stores/toasts.js';
import UsersView from '../src/views/UsersView.vue';
import { jsonResponse, mountWithApp, stubFetch } from './helpers.js';

const mounted: { unmount: () => void }[] = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

// The signed-in admin from test/helpers.ts has id u1
const users = [
  { id: 'u1', username: 'erika', role: 'admin', locale: 'de', createdAt: '2026-01-05T10:00:00.000Z' },
  { id: 'u2', username: 'max', role: 'viewer', locale: 'en', createdAt: '2026-02-10T23:30:00.000Z' },
];
const club = { id: 'c1', name: 'MV Beispielstadt', shortName: 'MV', legalName: null, logoAssetId: null, ordererName: null, ordererPhone: null, ordererEmail: null, orderNumberPrefix: 'BE', standardNote: null, timezone: 'Europe/Berlin', defaultLocale: 'de' };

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
      if (url === '/api/users') return { users };
      if (url === '/api/club') return { club };
      return jsonResponse({ error: 'notFound' }, 404);
    }
    calls.push({ method, url, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    const failure = fail[`${method} ${url}`];
    if (failure) return jsonResponse({ error: failure.error }, failure.status);
    return method === 'DELETE' ? new Response(null, { status: 204 }) : jsonResponse({ user: users[1] }, method === 'POST' ? 201 : 200);
  });
  return calls;
}

async function mountUsers() {
  const view = defineComponent({ render: () => [h(UsersView), h(UiConfirmDialog)] });
  const result = await mountWithApp(view, { user: { role: 'admin' }, locale: 'en', route: '/users', attach: true });
  mounted.push(result.wrapper);
  return result;
}
const toasts = (pinia: Pinia) => useToastsStore(pinia).items.map((toast) => toast.text);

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
  const el = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`no button "${text}"`);
  el.click();
  await flushPromises();
}
const clickLabelled = async (label: string) => {
  (document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click();
  await flushPromises();
};
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? '';

describe('users', () => {
  it('lists accounts with role and language, marks the signed-in user and protects them from deletion', async () => {
    api();
    const { wrapper } = await mountUsers();
    const rows = wrapper.findAll('tbody tr').map((row) => row.text());
    expect(rows[0]).toContain('erika');
    expect(rows[0]).toContain('you');
    expect(rows[0]).toContain('Admin');
    expect(rows[1]).toContain('max');
    expect(rows[1]).toContain('Viewer');
    expect(rows[1]).toContain('English');
    // 23:30 UTC on the 10th is already the 11th in the club's time zone (Berlin)
    expect(rows[1]).toContain('02/11/2026');
    expect(rows[0]).toContain('01/05/2026');
    expect(wrapper.find('button[aria-label="Delete erika"]').exists()).toBe(false);
    expect(wrapper.find('button[aria-label="Delete max"]').exists()).toBe(true);
  });

  it('creates a user with the club default language preselected', async () => {
    const calls = api();
    const { pinia } = await mountUsers();
    await click('New user');
    expect(control<HTMLSelectElement>('Language').value).toBe('de');
    await fill('Username', ' anna ');
    await fill('Password', 'correct horse battery');
    await fill('Role', 'editor');
    await click('Create');
    expect(calls).toEqual([{ method: 'POST', url: '/api/users', body: { username: 'anna', password: 'correct horse battery', role: 'editor', locale: 'de' } }]);
    expect(toasts(pinia)).toEqual(['User anna created.']);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('counts the missing password characters and refuses a short password', async () => {
    const calls = api();
    await mountUsers();
    await click('New user');
    await fill('Username', 'anna');
    await fill('Password', 'short');
    expect(dialogText()).toContain('7 more characters needed');
    await click('Create');
    expect(calls).toEqual([]);
    expect(dialogText()).toContain('The password needs at least 12 characters.');
    await fill('Password', 'a-much-longer-passphrase-1');
    expect(dialogText()).toContain('Strong.');
  });

  it('shows a taken username under the username field', async () => {
    api({ 'POST /api/users': { status: 409, error: 'usernameTaken' } });
    await mountUsers();
    await click('New user');
    await fill('Username', 'max');
    await fill('Password', 'correct horse battery');
    await click('Create');
    expect(dialogText()).toContain('This username is already taken.');
    expect(control<HTMLInputElement>('Username').value).toBe('max');
  });

  it('changes role and language of an existing user', async () => {
    const calls = api();
    await mountUsers();
    await clickLabelled('Edit max');
    expect(dialogText()).toContain('Can read everything');
    await fill('Role', 'editor');
    await fill('Language', 'de');
    await click('Save');
    expect(calls).toEqual([{ method: 'PATCH', url: '/api/users/u2', body: { role: 'editor', locale: 'de' } }]);
  });

  it('keeps the dialog open and explains lastAdmin when the last admin is demoted', async () => {
    api({ 'PATCH /api/users/u1': { status: 409, error: 'lastAdmin' } });
    await mountUsers();
    await clickLabelled('Edit erika');
    await fill('Role', 'viewer');
    await click('Save');
    expect(dialogText()).toContain('There must be at least one admin.');
  });

  it('resets a password', async () => {
    const calls = api();
    const { pinia } = await mountUsers();
    await clickLabelled('Reset password of max');
    await fill('New password', 'brand-new-passphrase');
    const submit = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent?.trim() === 'Reset password') as HTMLElement;
    submit.click();
    await flushPromises();
    expect(calls).toEqual([{ method: 'PATCH', url: '/api/users/u2', body: { password: 'brand-new-passphrase' } }]);
    expect(toasts(pinia)).toEqual(['Password of max reset.']);
  });

  it('deletes after confirmation', async () => {
    const calls = api();
    const { pinia } = await mountUsers();
    await clickLabelled('Delete max');
    expect(dialogText()).toContain('Delete user max?');
    await click('Delete');
    expect(calls).toEqual([{ method: 'DELETE', url: '/api/users/u2', body: undefined }]);
    expect(toasts(pinia)).toEqual(['User max deleted.']);
  });

  it('explains why the last admin cannot be deleted', async () => {
    api({ 'DELETE /api/users/u2': { status: 409, error: 'lastAdmin' } });
    const { pinia } = await mountUsers();
    await clickLabelled('Delete max');
    await click('Delete');
    expect(toasts(pinia)).toEqual(['There must be at least one admin.']);
  });
});
