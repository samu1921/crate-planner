import { api } from '../http.js';
import type { ConsentRequest, Id, OAuthGrant } from './types.js';

export const getConsentRequest = (requestId: string) => api<ConsentRequest>('GET', `/api/oauth/requests/${requestId}`);
/** Answers with where to send the browser next (back to the client, with the code or an error) */
export const decideConsent = (requestId: string, approve: boolean) => api<{ redirectTo: string }>('POST', `/api/oauth/requests/${requestId}`, { approve });
export const listGrants = () => api<{ grants: OAuthGrant[] }>('GET', '/api/oauth/grants');
/** Revokes the grant and all its tokens */
export const revokeGrant = (id: Id) => api<void>('DELETE', `/api/oauth/grants/${id}`);
