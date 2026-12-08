import { afterEach, beforeEach } from 'vitest';

/**
 * Safety net: a request that no test stubbed must not reach the network (it used to print ECONNREFUSED noise and
 * could hide a missing stub). `stubFetch` replaces this; `vi.unstubAllGlobals()` brings it back, so it also catches
 * requests that fire after a test's own stub is gone. The test fails and names the requests.
 */
const unstubbed: string[] = [];

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  unstubbed.push(`${init?.method ?? 'GET'} ${String(input)}`);
  throw new TypeError(`unstubbed fetch: ${init?.method ?? 'GET'} ${String(input)}`);
}) as typeof fetch;

beforeEach(() => {
  unstubbed.length = 0;
});

afterEach(() => {
  if (unstubbed.length > 0) {
    const calls = [...new Set(unstubbed)].join(', ');
    unstubbed.length = 0;
    throw new Error(`Unstubbed fetch calls: ${calls}`);
  }
});
