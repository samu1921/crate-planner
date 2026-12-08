import { api, withQuery } from '../http.js';
import type { EventHistoryView, EventInput, EventRecord, EventWithEditions, Id } from './types.js';

export const listEvents = (options: { includeInactive?: boolean } = {}) => api<{ events: EventWithEditions[] }>('GET', withQuery('/api/events', options));
export const getEvent = (id: Id) => api<{ event: EventWithEditions }>('GET', `/api/events/${id}`);
export const createEvent = (input: EventInput) => api<{ event: EventRecord }>('POST', '/api/events', input);
/** `referenceCycle` when two events would reference each other */
export const updateEvent = (id: Id, patch: Partial<EventInput>) => api<{ event: EventRecord }>('PATCH', `/api/events/${id}`, patch);
/** Admin only; `inUse` while editions exist */
export const deleteEvent = (id: Id) => api<void>('DELETE', `/api/events/${id}`);
/** Ordered vs. consumed per category and variety, newest edition first (default 5 editions) */
export const getEventHistory = (id: Id, maxEditions?: number) => api<EventHistoryView>('GET', withQuery(`/api/events/${id}/history`, { maxEditions }));
