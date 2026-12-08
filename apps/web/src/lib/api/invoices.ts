import { api } from '../http.js';
import type { Id, Invoice, InvoiceApplied, InvoiceInput, InvoiceMappingInput } from './types.js';

/** 404 `notFound` (details.entity = `invoice`) while none was recorded */
export const getInvoice = (editionId: Id) => api<Invoice>('GET', `/api/editions/${editionId}/invoice`);
/** Replaces a previously recorded invoice of the edition */
export const recordInvoice = (editionId: Id, input: InvoiceInput) => api<Invoice>('PUT', `/api/editions/${editionId}/invoice`, input);
/** Maps lines to existing articles or creates new ones; remembers the mapping unless `rememberAlias: false` */
export const confirmMapping = (invoiceId: Id, input: InvoiceMappingInput) => api<Invoice>('POST', `/api/invoices/${invoiceId}/mapping`, input);
/** `invoiceUnmatched`; `invoiceDiscrepancies` unless `force` */
export const applyInvoice = (invoiceId: Id, force = false) => api<InvoiceApplied>('POST', `/api/invoices/${invoiceId}/apply`, { force });
