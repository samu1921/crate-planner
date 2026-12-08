import { api } from '../http.js';
import type { Club, ClubUpdate, Id } from './types.js';

export const getClub = () => api<{ club: Club }>('GET', '/api/club');
export const updateClub = (patch: ClubUpdate) => api<{ club: Club }>('PATCH', '/api/club', patch);
/** The file goes as the request body; png, jpeg, webp or svg, at most 1 MB (`imageTooLarge`) */
export const uploadLogo = (file: Blob) => api<{ club: Club }>('PUT', '/api/club/logo', file);
export const deleteLogo = () => api<void>('DELETE', '/api/club/logo');
/** URL for an `<img src>`: the assets are served to signed-in users with a session cookie */
export const assetUrl = (id: Id) => `/api/assets/${id}`;
