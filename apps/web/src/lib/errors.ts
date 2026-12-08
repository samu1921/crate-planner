import type { Role } from '@crate-planner/domain';
import { ApiError } from './http.js';

type Translate = (key: string, params?: Record<string, unknown>) => string;

export interface ErrorMessageOptions {
  /** `te` of vue-i18n; without it a key counts as missing when `t` answers with the key itself */
  has?: (key: string) => boolean;
  /** Labels for validation paths: `{ 'bufferPercent': 'Puffer' }`, so "Ungültig: Puffer" instead of the raw path */
  fields?: Record<string, string>;
}

interface Candidate {
  name?: unknown;
}

/** Names from `ambiguousRef` details, joined for the message. */
function candidateNames(details: unknown): string {
  const list = (details as { candidates?: Candidate[] } | undefined)?.candidates;
  return Array.isArray(list) ? list.map((c) => String(c.name ?? '')).filter(Boolean).join(', ') : '';
}

/** Path of the first zod issue of a `validation` error, if the server sent any. */
function firstIssuePath(details: unknown): string {
  return Array.isArray(details) ? String((details[0] as { path?: unknown } | undefined)?.path ?? '') : '';
}

/**
 * The message key and parameters for an error. Some codes have a richer variant that is used when the server sent
 * the detail it needs: `validationField`, `forbiddenRole`, `ambiguousRefCandidates`, `unknownRefNamed`.
 */
function messageFor(error: ApiError, options: ErrorMessageOptions): [key: string, params: Record<string, unknown>] {
  const details = error.details as Record<string, unknown> | undefined;
  switch (error.code) {
    case 'validation': {
      const path = firstIssuePath(error.details);
      if (path) return ['errors.validationField', { field: options.fields?.[path] ?? path }];
      break;
    }
    case 'forbidden':
      if (typeof details?.required === 'string') return ['errors.forbiddenRole', { role: details.required as Role }];
      break;
    case 'ambiguousRef': {
      const candidates = candidateNames(error.details);
      if (candidates) return ['errors.ambiguousRefCandidates', { candidates }];
      break;
    }
    case 'unknownRef':
      if (typeof details?.ref === 'string') return ['errors.unknownRefNamed', { ref: details.ref }];
      break;
  }
  return [`errors.${error.code}`, {}];
}

/**
 * Translated text for any error thrown by an API call: `errors.<code>` (richer variants where the server sent
 * details), `errors.offline` for a lost connection, else `errors.unknown`. Never shows server prose.
 */
export function errorMessage(error: unknown, t: Translate, options: ErrorMessageOptions = {}): string {
  const has = (key: string) => (options.has ? options.has(key) : t(key) !== key);
  if (!(error instanceof ApiError)) return t('errors.unknown');
  const [key, params] = messageFor(error, options);
  if (key === 'errors.forbiddenRole') return t(key, { role: t(`enums.role.${params.role as Role}`) });
  if (has(key)) return t(key, params);
  return t(has(`errors.${error.code}`) ? `errors.${error.code}` : 'errors.unknown');
}

/** Older call sites: `errorText(t, te, error)` */
export function errorText(t: (key: string) => string, has: (key: string) => boolean, error: unknown): string {
  return errorMessage(error, t, { has });
}
