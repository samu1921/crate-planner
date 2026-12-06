import { z } from 'zod';
import { notFound, parse } from '../errors.js';

/** A path id; anything that is not a uuid cannot exist, so it is a 404 like an unknown id. */
export function idParam(params: unknown, entity: string, name = 'id'): string {
  const value = (params as Record<string, string>)[name];
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw notFound(entity);
  return parsed.data;
}

/**
 * REST bodies may say `eventId`/`supplierId`/`articleId` where the tool vocabulary says `event`/`supplier`/`article`
 * (a ref accepts the uuid). Renames those keys so one schema serves both.
 */
export function withRefKeys(body: unknown, renames: Record<string, string>): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const result: Record<string, unknown> = { ...body };
  for (const [from, to] of Object.entries(renames)) {
    if (from in result && !(to in result)) result[to] = result[from];
    delete result[from];
  }
  return result;
}

/** Same for the objects inside an array member, e.g. `lines: [{ articleId }]`. */
export function withRefKeysIn(body: unknown, key: string, renames: Record<string, string>): unknown {
  if (typeof body !== 'object' || body === null || !Array.isArray((body as Record<string, unknown>)[key])) return body;
  const record = body as Record<string, unknown[]>;
  return { ...record, [key]: record[key]!.map((item) => withRefKeys(item, renames)) };
}

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
export const booleanQuery = (request: { query: unknown }, key: string): boolean | undefined =>
  parse(z.object({ [key]: flag.optional() }), request.query)[key] as boolean | undefined;
