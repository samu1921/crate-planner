import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { isPublicAddress } from './ip.js';

/** Fetches the JSON document behind a CIMD client_id. Injectable so tests never touch the network. */
export type ClientMetadataFetcher = (url: string) => Promise<unknown>;

export const CIMD_TIMEOUT_MS = 5000;
export const CIMD_MAX_BYTES = 10 * 1024;
/** Cached documents are refetched when older than this */
export const CIMD_CACHE_MS = 24 * 3600_000;

export class MetadataFetchError extends Error {}

/** A client_id that is an https URL with a path and no fragment or credentials is a Client ID Metadata Document URL. */
export function isCimdClientId(clientId: string): boolean {
  if (!clientId.startsWith('https://') || clientId.length > 2000) return false;
  try {
    const url = new URL(clientId);
    // URL parsing already resolves dot segments, so they are looked for in the raw text
    return url.pathname !== '/' && !url.hash && !url.username && !url.password && !/\/\.\.?(\/|\?|$)/.test(clientId.slice('https://'.length));
  } catch {
    return false;
  }
}

/**
 * DNS lookup that refuses non-public addresses. Node connects to exactly the address handed back here, so a hostname
 * cannot resolve to something harmless for the check and to something internal for the connection (DNS rebinding).
 */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 4);
    const list = addresses as unknown as { address: string; family: number }[];
    if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) {
      return callback(new MetadataFetchError(`${hostname} does not resolve to a public address`), '', 4);
    }
    if (options.all) return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    return callback(null, list[0]!.address, list[0]!.family);
  });
};

/** Production fetcher: https only, public addresses only, 5 s, 10 kB, no redirects. */
export const fetchClientMetadata: ClientMetadataFetcher = (rawUrl) =>
  new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return reject(new MetadataFetchError('invalid url'));
    }
    if (url.protocol !== 'https:') return reject(new MetadataFetchError('https required'));
    // IP literals skip the DNS lookup entirely, so they are checked here
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !isPublicAddress(host)) return reject(new MetadataFetchError('address is not public'));

    const req = request(
      url,
      { method: 'GET', lookup: publicOnlyLookup, agent: false, headers: { accept: 'application/json' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return fail(new MetadataFetchError(`status ${res.statusCode}`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > CIMD_MAX_BYTES) return fail(new MetadataFetchError('document too large'));
          chunks.push(chunk);
        });
        res.on('end', () => {
          let document: unknown;
          try {
            document = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            return fail(new MetadataFetchError('not JSON'));
          }
          settle(() => resolve(document));
        });
        res.on('error', fail);
      },
    );
    // One deadline for the whole exchange (a slow-drip body would defeat a socket idle timeout)
    const timer = setTimeout(() => fail(new MetadataFetchError('timeout')), CIMD_TIMEOUT_MS);
    let done = false;
    function settle(action: () => void) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      action();
    }
    function fail(error: Error) {
      settle(() => reject(error));
      req.destroy();
    }
    req.on('error', fail);
    req.end();
  });

let current: ClientMetadataFetcher = fetchClientMetadata;

/** The fetcher the OAuth routes use; tests swap it out with `setClientMetadataFetcher`. */
export const getClientMetadataFetcher = (): ClientMetadataFetcher => current;

/** Replaces the fetcher and returns a function that restores the previous one. */
export function setClientMetadataFetcher(fetcher: ClientMetadataFetcher): () => void {
  const previous = current;
  current = fetcher;
  return () => {
    current = previous;
  };
}
