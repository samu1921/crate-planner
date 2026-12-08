import type { CallToolResult } from '@modelcontextprotocol/server';
import { ApiError } from '../errors.js';

type Details = Record<string, unknown>;

const asRecord = (details: unknown): Details => (typeof details === 'object' && details !== null && !Array.isArray(details) ? (details as Details) : {});
const text = (value: unknown, fallback = '?'): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : fallback);

/**
 * One actionable sentence per error code, in English (the model reads it, not the user): the code, what went wrong,
 * and the call that fixes it. Codes without a dedicated sentence still name the code and the status.
 */
export function describeApiError(error: ApiError): string {
  const d = asRecord(error.details);
  const entity = text(d.entity, 'item');
  switch (error.code) {
    case 'versionConflict': {
      const version = text(d.currentVersion);
      return `versionConflict: The edition changed (now version ${version}). Call get_edition and retry with expectedVersion ${version}.`;
    }
    case 'forecastStale':
      return `forecastStale: The edition changed after this forecast was made (edition is now at version ${text(d.currentVersion)}, the forecast was made at version ${text(d.forecastVersion)}). Call suggest_order again and apply the new forecastId.`;
    case 'ambiguousRef': {
      const candidates = Array.isArray(d.candidates) ? (d.candidates as { id?: unknown; name?: unknown }[]).map((c) => `"${text(c.name)}" (${text(c.id)})`) : [];
      return `ambiguousRef: "${text(d.ref)}" matches several ${entity} entries: ${candidates.join(', ')}. Ask the user which one is meant, or retry with the id.`;
    }
    case 'unknownRef':
      return `unknownRef: There is no ${entity} "${text(d.ref)}". Check the spelling or look the name up with list_assortment or list_events; create it first if it is new.`;
    case 'notFound':
      return `notFound: The ${entity} does not exist (or belongs to another club). Look it up again with list_events, get_edition or list_assortment.`;
    case 'forbidden':
      return `forbidden: This needs edit rights (role ${text(d.required, 'editor')} or higher), which this user does not have. Tell the user to ask an administrator for edit rights.`;
    case 'editionExists':
      return `editionExists: An edition of this event already exists for that year${d.editionId ? ` (editionId ${text(d.editionId)})` : ''}. Use get_edition or update_edition instead of creating it again.`;
    case 'editionNotDraft':
      return 'editionNotDraft: Only editions in status draft can be changed this way. Use update_edition to move the status back to draft first, if the user wants that.';
    case 'editionSettled':
      return 'editionSettled: The edition is settled and can no longer be changed.';
    case 'invalidStatusTransition':
      return `invalidStatusTransition: The status cannot move from ${text(d.from)} to ${text(d.to)}. Any change between draft, ordered and delivered is allowed; settled is only reached through apply_invoice and cannot be left again.`;
    case 'invoiceUnmatched':
      return `invoiceUnmatched: Invoice lines ${Array.isArray(d.lineIndexes) ? d.lineIndexes.join(', ') : '?'} (lineIndex) have no article. Call confirm_invoice_mapping for them, then apply_invoice again.`;
    case 'invoiceDiscrepancies': {
      const items = Array.isArray(d.discrepancies) ? (d.discrepancies as { message?: unknown }[]).map((x) => text(x.message)).join(' ') : '';
      return `invoiceDiscrepancies: The invoice has discrepancies. ${items} Ask the user; if the invoice is right as printed, call apply_invoice with force=true, otherwise record it again with corrected lines.`;
    }
    case 'nameTaken':
      return `nameTaken: That name${d.field ? ` (${text(d.field)})` : ''} is already used by another entry. Choose a different one or update the existing entry.`;
    case 'inUse':
      return 'inUse: The entry is still in use.';
    case 'substituteCycle':
    case 'referenceCycle':
      return `${error.code}: The change would make the substitute or reference chain circular. Choose a different target.`;
    case 'pdfRendererUnavailable':
      return 'pdfRendererUnavailable: The PDF service is not reachable right now. Try again in a minute; if it keeps failing, tell the user.';
    case 'validation': {
      const issues = Array.isArray(error.details)
        ? (error.details as { path?: unknown; message?: unknown }[]).map((i) => `${i.path ? `${text(i.path)}: ` : ''}${text(i.message, 'invalid')}`).join('; ')
        : 'invalid input';
      return `validation: ${issues}. Correct the input and retry.`;
    }
    default:
      return `${error.code}: The request was refused (HTTP ${error.status}).`;
  }
}

/** A tool-level failure (`isError`), which the model sees and can react to, as opposed to a protocol error. */
export const toolError = (message: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: message }] });

/**
 * Maps a thrown error to a tool result. Unexpected errors are logged and answered generically: no message, no stack
 * trace leaves the server.
 */
export function errorResult(error: unknown, log: (error: unknown) => void): CallToolResult {
  if (error instanceof ApiError) return toolError(describeApiError(error));
  log(error);
  return toolError('internalError: Something went wrong on the server. Try again once; if it fails again, tell the user and do not retry further.');
}
