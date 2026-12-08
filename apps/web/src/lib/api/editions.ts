import { api, apiBlob, withQuery } from '../http.js';
import { saveBlob } from '../download.js';
import type {
  Edition,
  EditionCreate,
  EditionDetail,
  EditionFilter,
  EditionListItem,
  EditionUpdate,
  Id,
  Locale,
  OrderLinePatch,
  OrderLinesInput,
} from './types.js';

export const listEditions = (filter: EditionFilter = {}) => api<{ editions: EditionListItem[] }>('GET', withQuery('/api/editions', { ...filter }));
/** Prefilled from the previous edition and the event defaults; `editionExists` (details: `editionId`) for a duplicate year */
export const createEdition = (input: EditionCreate) => api<Edition>('POST', '/api/editions', input);
/** Edition with lines, the latest forecast and the invoice status */
export const getEdition = (id: Id) => api<EditionDetail>('GET', `/api/editions/${id}`);
/** `versionConflict` when `expectedVersion` is outdated, `invalidStatusTransition` */
export const updateEdition = (id: Id, patch: EditionUpdate) => api<Edition>('PATCH', `/api/editions/${id}`, patch);
/** Admin only, drafts only (`editionNotDraft`) */
export const deleteEdition = (id: Id) => api<void>('DELETE', `/api/editions/${id}`);
export const setOrderLines = (id: Id, input: OrderLinesInput) => api<Edition>('PUT', `/api/editions/${id}/lines`, input);
/** A settled edition still accepts corrections of consumption, sold-out and note */
export const updateOrderLine = (id: Id, lineId: Id, patch: OrderLinePatch) => api<Edition>('PATCH', `/api/editions/${id}/lines/${lineId}`, patch);

/** URL of the order PDF (for a plain link); `downloadEditionPdf` is the usual way. */
export const pdfUrl = (id: Id, locale?: Locale) => withQuery(`/api/editions/${id}/pdf`, { locale });

/** Renders the order PDF and saves it under the filename the server chose */
export async function downloadEditionPdf(id: Id, locale?: Locale): Promise<string> {
  const { blob, filename } = await apiBlob(pdfUrl(id, locale), 'order.pdf');
  saveBlob(blob, filename);
  return filename;
}
