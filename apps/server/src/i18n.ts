import { translator as catalogTranslator, type Translate } from '@crate-planner/i18n';
import type { Locale } from '@crate-planner/domain';

/** Server-side catalog access (PDF, MCP summaries, trace sentences): locale → German → key. */
export function translator(locale: Locale): Translate {
  return catalogTranslator(locale);
}
