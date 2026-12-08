import { api } from '../http.js';
import type { Health } from './types.js';

export const getHealth = () => api<Health>('GET', '/api/health');
