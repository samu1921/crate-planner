/**
 * Message formatter for the syntax subset shared with vue-i18n (see docs/plan/i18n.md): named `{x}` interpolation
 * and `|` plurals selected by `count`. It exists so the server (PDF, MCP summaries) renders the same catalogs as the
 * web UI without pulling in vue-i18n.
 */

export type MessageParams = Record<string, string | number>;

/** vue-i18n's default plural rule: 2 forms → 1 is singular; 3 forms → 0 / 1 / many. */
export function pluralIndex(count: number, forms: number): number {
  const n = Math.abs(count);
  if (forms === 2) return n ? (n > 1 ? 1 : 0) : 1;
  return n ? Math.min(n, 2) : 0;
}

/** Splits a message into its plural forms (trimmed, like vue-i18n). */
export function pluralForms(message: string): string[] {
  return message.split('|').map((form) => form.trim());
}

/** Placeholder names used by a message, without duplicates. */
export function placeholders(message: string): string[] {
  return [...new Set([...message.matchAll(/\{\s*([A-Za-z_][\w]*)\s*\}/g)].map((m) => m[1]!))];
}

export function formatMessage(message: string, params: MessageParams = {}): string {
  const forms = pluralForms(message);
  const count = typeof params.count === 'number' ? params.count : Number(params.count ?? 1);
  const form = forms.length > 1 ? forms[Math.min(pluralIndex(Number.isNaN(count) ? 1 : count, forms.length), forms.length - 1)]! : forms[0]!;
  // A missing parameter renders as empty text, as in vue-i18n.
  return form.replace(/\{\s*([A-Za-z_][\w]*)\s*\}/g, (_match, name: string) => String(params[name] ?? ''));
}
