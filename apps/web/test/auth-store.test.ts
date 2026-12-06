import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n.js';
import { useAuthStore } from '../src/stores/auth.js';

const user = (locale: 'de' | 'en', role: 'viewer' | 'editor' | 'admin' = 'editor') => ({
  id: '1', username: 'erika', role, locale, club: { id: 'c', shortName: 'MV' },
});

beforeEach(() => setActivePinia(createPinia()));
afterEach(() => vi.unstubAllGlobals());

function stubApi(...bodies: unknown[]) {
  const fetchMock = vi.fn();
  for (const body of bodies) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('auth store', () => {
  it("adopts a signed-in user's own locale", async () => {
    stubApi({ user: user('en') });
    const auth = useAuthStore();
    await auth.check();
    expect(auth.user?.username).toBe('erika');
    expect(i18n.global.locale.value).toBe('en');
    expect(auth.checked).toBe(true);
  });

  it('applies a language switch at once and saves it to the account when signed in', async () => {
    const fetchMock = stubApi({ user: user('de') }, { user: user('en') });
    const auth = useAuthStore();
    await auth.check();
    await auth.changeLocale('en');
    expect(i18n.global.locale.value).toBe('en');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/auth/me', expect.objectContaining({ method: 'PATCH', body: '{"locale":"en"}' }));
  });

  it('does not call the API for a language switch while signed out', async () => {
    const fetchMock = stubApi({ user: null });
    const auth = useAuthStore();
    await auth.check();
    await auth.changeLocale('de');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(i18n.global.locale.value).toBe('de');
  });

  it('knows the role hierarchy', async () => {
    stubApi({ user: user('de', 'editor') });
    const auth = useAuthStore();
    expect(auth.can('viewer')).toBe(false);
    await auth.check();
    expect([auth.can('viewer'), auth.can('editor'), auth.can('admin'), auth.isAdmin]).toEqual([true, true, false, false]);
  });
});
