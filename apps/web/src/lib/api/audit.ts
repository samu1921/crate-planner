import { api, withQuery } from '../http.js';
import type { AuditPage } from './types.js';

/** Admin only; newest first. Pass the previous page's `next` as `before` for older entries. */
export const listAudit = (options: { limit?: number; before?: number } = {}) => api<AuditPage>('GET', withQuery('/api/audit', options));
