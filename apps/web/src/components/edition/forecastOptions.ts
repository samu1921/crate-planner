import type { ForecastRequestBody } from '../../lib/api/index.js';

/** How a variety that is added to the order gets its quantity */
export type AddMode = 'history' | 'share' | 'packages';

export interface AddRow {
  varietyId: string;
  /** `''` = let the server pick the variety's most recently used article of the supplier */
  articleId: string;
  mode: AddMode;
  share: number | null;
  packages: number | null;
}

export interface SwapRow {
  varietyId: string;
  articleId: string;
}

/** The suggestion form as the user fills it; `toRequest` turns it into the API body. */
export interface ForecastOptions {
  /** `null` = the edition's own headcount */
  headcount: number | null;
  /** Demand change in percent (+10 = ten percent more); 0 = unchanged */
  demandPercent: number;
  historyCount: number | null;
  /** Event id whose history to use instead of the own one; `''` = default */
  basedOnEvent: string;
  /** Buffer override in percent by category id; `null`/missing = category default */
  buffers: Record<string, number | null>;
  /** Variety ids */
  remove: string[];
  add: AddRow[];
  swap: SwapRow[];
}

export const emptyOptions = (): ForecastOptions => ({ headcount: null, demandPercent: 0, historyCount: null, basedOnEvent: '', buffers: {}, remove: [], add: [], swap: [] });

/** Only what differs from the defaults goes into the request, so the server's own defaults stay in charge. */
export function toRequest(options: ForecastOptions): ForecastRequestBody {
  const body: ForecastRequestBody = {};
  if (options.headcount !== null) body.headcount = options.headcount;
  if (options.demandPercent !== 0) body.demandFactor = Math.round((1 + options.demandPercent / 100) * 10_000) / 10_000;
  if (options.historyCount !== null) body.historyCount = options.historyCount;
  if (options.basedOnEvent) body.basedOnEvent = options.basedOnEvent;

  const buffers = Object.entries(options.buffers).filter((entry): entry is [string, number] => entry[1] !== null);
  if (buffers.length > 0) body.bufferPercent = Object.fromEntries(buffers);
  if (options.remove.length > 0) body.remove = options.remove;

  const add = options.add
    .filter((row) => row.varietyId !== '')
    .map((row) => ({
      variety: row.varietyId,
      ...(row.articleId && { article: row.articleId }),
      ...(row.mode === 'share' && row.share !== null && { initialSharePercent: row.share }),
      ...(row.mode === 'packages' && row.packages !== null && { manualPackages: row.packages }),
    }));
  if (add.length > 0) body.add = add;

  const swap = options.swap.filter((row) => row.varietyId !== '' && row.articleId !== '').map((row) => ({ variety: row.varietyId, article: row.articleId }));
  if (swap.length > 0) body.swap = swap;
  return body;
}

/** Number of changed settings, for the summary of the collapsed form */
export function changeCount(options: ForecastOptions): number {
  const body = toRequest(options);
  return Object.keys(body).length;
}
