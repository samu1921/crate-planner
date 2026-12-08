import { api, withQuery } from '../http.js';
import type {
  Article,
  ArticleFilter,
  ArticleInput,
  Assortment,
  Category,
  CategoryInput,
  Id,
  Supplier,
  SupplierInput,
  Variety,
  VarietyInput,
} from './types.js';

/** The tree of categories → varieties → articles plus suppliers. Inactive entries only with `includeInactive`. */
export const getAssortment = (options: { includeInactive?: boolean; supplier?: string } = {}) =>
  api<Assortment>('GET', withQuery('/api/assortment', options));

// Suppliers
export const listSuppliers = () => api<{ suppliers: Supplier[] }>('GET', '/api/suppliers');
export const createSupplier = (input: SupplierInput) => api<{ supplier: Supplier }>('POST', '/api/suppliers', input);
export const updateSupplier = (id: Id, patch: Partial<SupplierInput>) => api<{ supplier: Supplier }>('PATCH', `/api/suppliers/${id}`, patch);
/** Admin only; `inUse` while articles or editions reference it */
export const deleteSupplier = (id: Id) => api<void>('DELETE', `/api/suppliers/${id}`);

// Categories
export const listCategories = () => api<{ categories: Category[] }>('GET', '/api/categories');
export const createCategory = (input: CategoryInput) => api<{ category: Category }>('POST', '/api/categories', input);
export const updateCategory = (id: Id, patch: Partial<CategoryInput>) => api<{ category: Category }>('PATCH', `/api/categories/${id}`, patch);
export const deleteCategory = (id: Id) => api<void>('DELETE', `/api/categories/${id}`);

// Varieties
export const listVarieties = () => api<{ varieties: Variety[] }>('GET', '/api/varieties');
export const createVariety = (input: VarietyInput) => api<{ variety: Variety }>('POST', '/api/varieties', input);
/** `substituteCycle` when A → B → A */
export const updateVariety = (id: Id, patch: Partial<VarietyInput>) => api<{ variety: Variety }>('PATCH', `/api/varieties/${id}`, patch);
export const deleteVariety = (id: Id) => api<void>('DELETE', `/api/varieties/${id}`);

// Articles (active ones unless `includeInactive`)
export const listArticles = (filter: ArticleFilter = {}) => api<{ articles: Article[] }>('GET', withQuery('/api/articles', { ...filter }));
export const createArticle = (input: ArticleInput) => api<{ article: Article }>('POST', '/api/articles', input);
export const updateArticle = (id: Id, patch: Partial<ArticleInput>) => api<{ article: Article }>('PATCH', `/api/articles/${id}`, patch);
export const deleteArticle = (id: Id) => api<void>('DELETE', `/api/articles/${id}`);
