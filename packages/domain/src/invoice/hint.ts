import type { InvoiceLineInput, ParsedPackage } from '../types.js';
import { parsePackageHint } from './parse.js';

/** The package hint of a line; when it is missing or yields nothing, the description is parsed instead. */
export function resolveHint(line: Pick<InvoiceLineInput, 'packageHint' | 'description'>): ParsedPackage {
  const fromHint = line.packageHint ? parsePackageHint(line.packageHint) : null;
  if (fromHint && fromHint.kind !== 'unknown') return fromHint;
  return parsePackageHint(line.description);
}
