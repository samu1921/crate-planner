import { api } from '../http.js';
import type { Id, UserAccount, UserCreate, UserUpdate } from './types.js';

export const listUsers = () => api<{ users: UserAccount[] }>('GET', '/api/users');
export const createUser = (input: UserCreate) => api<{ user: UserAccount }>('POST', '/api/users', input);
/** `lastAdmin` when the last administrator would be demoted */
export const updateUser = (id: Id, patch: UserUpdate) => api<{ user: UserAccount }>('PATCH', `/api/users/${id}`, patch);
/** `cannotDeleteSelf`, `lastAdmin` */
export const deleteUser = (id: Id) => api<void>('DELETE', `/api/users/${id}`);
