import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import * as api from '../lib/api/assortment.js';
import type { Article, Category, Supplier, Variety } from '../lib/api/types.js';

/**
 * Categories, varieties, articles and suppliers (inactive ones included) as flat lists with ids, loaded together and
 * cached. Screens read the lists and lookup maps; after a change they call `run(() => api…)` which refreshes the
 * cache, so the order screens and the admin screens never show different data.
 */
export const useAssortmentStore = defineStore('assortment', () => {
  const categories = shallowRef<Category[]>([]);
  const varieties = shallowRef<Variety[]>([]);
  const articles = shallowRef<Article[]>([]);
  const suppliers = shallowRef<Supplier[]>([]);
  const loaded = ref(false);
  const loading = ref(false);
  let pending: Promise<void> | null = null;

  const categoryById = computed(() => new Map(categories.value.map((c) => [c.id, c])));
  const varietyById = computed(() => new Map(varieties.value.map((v) => [v.id, v])));
  const articleById = computed(() => new Map(articles.value.map((a) => [a.id, a])));
  const supplierById = computed(() => new Map(suppliers.value.map((s) => [s.id, s])));

  const activeArticles = computed(() => articles.value.filter((a) => a.active));
  const activeVarieties = computed(() => varieties.value.filter((v) => v.active));

  const varietiesOf = (categoryId: string) => varieties.value.filter((v) => v.categoryId === categoryId);
  const articlesOf = (varietyId: string) => articles.value.filter((a) => a.varietyId === varietyId);

  /** Loads on first use; concurrent callers share one request. Throws ApiError. */
  function ensure(): Promise<void> {
    return loaded.value ? Promise.resolve() : refresh();
  }

  function refresh(): Promise<void> {
    pending ??= (async () => {
      loading.value = true;
      try {
        const [c, v, a, s] = await Promise.all([
          api.listCategories(),
          api.listVarieties(),
          api.listArticles({ includeInactive: true }),
          api.listSuppliers(),
        ]);
        categories.value = c.categories;
        varieties.value = v.varieties;
        articles.value = a.articles;
        suppliers.value = s.suppliers;
        loaded.value = true;
      } finally {
        loading.value = false;
        pending = null;
      }
    })();
    return pending;
  }

  /**
   * Runs a change and reloads the lists afterwards (also when it failed: a conflict usually means the lists were
   * stale). The change's own result or error is passed on.
   */
  async function run<T>(change: () => Promise<T>): Promise<T> {
    try {
      return await change();
    } finally {
      await refresh().catch(() => undefined);
    }
  }

  function reset() {
    categories.value = [];
    varieties.value = [];
    articles.value = [];
    suppliers.value = [];
    loaded.value = false;
  }

  return {
    categories, varieties, articles, suppliers, loaded, loading,
    categoryById, varietyById, articleById, supplierById, activeArticles, activeVarieties,
    varietiesOf, articlesOf, ensure, refresh, run, reset,
  };
});
