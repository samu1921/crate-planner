import { api } from '../http.js';
import type { Locale, SessionUser } from './types.js';

export const login = (username: string, password: string) => api<{ user: SessionUser }>('POST', '/api/auth/login', { username, password });
export const logout = () => api<void>('POST', '/api/auth/logout');
/** `{ user: null }` when signed out */
export const me = () => api<{ user: SessionUser | null }>('GET', '/api/auth/me');
export const updateMe = (locale: Locale) => api<{ user: SessionUser }>('PATCH', '/api/auth/me', { locale });
/** Signs out the user's other sessions */
export const changePassword = (current: string, next: string) => api<void>('POST', '/api/auth/password', { current, next });
