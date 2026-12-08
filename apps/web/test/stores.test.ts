import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, nextTick } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAsync } from '../src/composables/useAsync.js';
import { useAssortmentStore } from '../src/stores/assortment.js';
import { useAuthStore } from '../src/stores/auth.js';
import { useClubStore } from '../src/stores/club.js';
import { editor, jsonResponse, stubFetch } from './helpers.js';

beforeEach(() => setActivePinia(createPinia()));
afterEach(() => vi.unstubAllGlobals());

describe('auth store roles', () => {
  it('offers canEdit and isAdmin by role', () => {
    const auth = useAuthStore();
    expect([auth.canEdit, auth.isAdmin]).toEqual([false, false]);
    for (const [role, canEdit, isAdmin] of [['viewer', false, false], ['editor', true, false], ['admin', true, true]] as const) {
      auth.user = { ...editor, role };
      expect([role, auth.canEdit, auth.isAdmin]).toEqual([role, canEdit, isAdmin]);
    }
  });
});

describe('club store', () => {
  it('loads once for concurrent callers and builds the logo url', async () => {
    const fetchMock = stubFetch({ 'GET /api/club': { club: { id: 'c', shortName: 'MV', timezone: 'Europe/Berlin', logoAssetId: 'asset-9' } } });
    const club = useClubStore();
    await Promise.all([club.ensure(), club.ensure()]);
    await club.ensure();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(club.timezone).toBe('Europe/Berlin');
    expect(club.logoUrl).toBe('/api/assets/asset-9');
    club.reset();
    expect(club.club).toBeNull();
  });
});

describe('assortment store', () => {
  const lists = {
    'GET /api/categories': { categories: [{ id: 'c1', name: 'Bier', bufferPercent: 25, sortOrder: 0 }] },
    'GET /api/varieties': { varieties: [{ id: 'v1', name: 'Pils', category: 'Bier', categoryId: 'c1', substitute: null, substituteVarietyId: null, substituteFactor: 1, active: true, sortOrder: 0 }] },
    'GET /api/articles?includeInactive=true': {
      articles: [
        { id: 'a1', name: 'Kaiser', supplier: 'Muster', supplierId: 's1', variety: 'Pils', varietyId: 'v1', supplierArticleNo: '536', volumeMl: 500, unitsPerPackage: 20, packageLabel: '20 × 0,5 l', customPackageLabel: null, active: true },
        { id: 'a2', name: 'Alt', supplier: 'Muster', supplierId: 's1', variety: 'Pils', varietyId: 'v1', supplierArticleNo: null, volumeMl: 500, unitsPerPackage: 20, packageLabel: '20 × 0,5 l', customPackageLabel: null, active: false },
      ],
    },
    'GET /api/suppliers': { suppliers: [{ id: 's1', name: 'Muster', contactPerson: null, phone: null, email: null, address: null }] },
  };

  it('loads all four lists once and offers lookups', async () => {
    const fetchMock = stubFetch(lists);
    const store = useAssortmentStore();
    await Promise.all([store.ensure(), store.ensure()]);
    await store.ensure();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(store.articleById.get('a1')?.name).toBe('Kaiser');
    expect(store.activeArticles.map((a) => a.id)).toEqual(['a1']);
    expect(store.articlesOf('v1')).toHaveLength(2);
    expect(store.varietiesOf('c1').map((v) => v.name)).toEqual(['Pils']);
    expect(store.supplierById.get('s1')?.name).toBe('Muster');
  });

  it('reloads after a change, also when the change failed, and passes the result or error on', async () => {
    const fetchMock = stubFetch(lists);
    const store = useAssortmentStore();
    await store.ensure();
    fetchMock.mockClear();
    expect(await store.run(async () => 'done')).toBe('done');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    fetchMock.mockClear();
    await expect(store.run(() => Promise.reject(new Error('nameTaken')))).rejects.toThrow('nameTaken');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('can be loaded again after a failed load', async () => {
    stubFetch(() => jsonResponse({ error: 'internal' }, 500));
    const store = useAssortmentStore();
    await expect(store.ensure()).rejects.toMatchObject({ code: 'internal' });
    expect(store.loaded).toBe(false);
    stubFetch(lists);
    await store.ensure();
    expect(store.loaded).toBe(true);
  });
});

describe('useAsync', () => {
  function run<T>(fn: () => Promise<T>) {
    let state!: ReturnType<typeof useAsync<T>>;
    mount(defineComponent({ setup: () => ((state = useAsync(fn)), () => h('i')) }));
    return state;
  }

  it('runs on mount, exposes data and loading, and retries after a failure', async () => {
    let attempt = 0;
    const state = run(async () => {
      if (++attempt === 1) throw new Error('first fails');
      return 'ok';
    });
    expect(state.loading.value).toBe(true);
    await flushPromises();
    expect(state.error.value).toBeInstanceOf(Error);
    expect(state.data.value).toBeUndefined();
    expect(state.loading.value).toBe(false);
    await state.retry();
    expect(state.error.value).toBeNull();
    expect(state.data.value).toBe('ok');
    expect(state.loaded.value).toBe(true);
  });

  it('lets only the latest run count', async () => {
    const resolvers: ((value: string) => void)[] = [];
    let state!: ReturnType<typeof useAsync<string, [string]>>;
    mount(defineComponent({ setup: () => ((state = useAsync((_id: string) => new Promise<string>((resolve) => resolvers.push(resolve)))), () => h('i')) }));
    const slow = state.run('old');
    const fast = state.run('new');
    resolvers[1]!('new result');
    resolvers[0]!('old result');
    await Promise.all([slow, fast]);
    await nextTick();
    expect(state.data.value).toBe('new result');
  });
});
