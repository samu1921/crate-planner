import { describe, expect, it } from 'vitest';
import { CIMD_MAX_BYTES, fetchClientMetadata, isCimdClientId, publicOnlyLookup } from '../src/oauth/cimd.js';
import { isPublicAddress } from '../src/oauth/ip.js';

describe('isPublicAddress (SSRF guard)', () => {
  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.15.255.255',
    '172.32.0.1',
    '100.63.255.255',
    '2606:4700:4700::1111',
    '2a00:1450:4001:81b::200e',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
    '64:ff9b::808:808',
    '2002:808:808::1',
  ])('allows the public address %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    ['loopback', '127.0.0.1'],
    ['loopback range', '127.255.255.254'],
    ['this network', '0.0.0.0'],
    ['private 10/8', '10.1.2.3'],
    ['private 172.16/12', '172.16.0.1'],
    ['private 172.31', '172.31.255.255'],
    ['private 192.168/16', '192.168.1.1'],
    ['carrier-grade NAT', '100.64.0.1'],
    ['link-local / cloud metadata', '169.254.169.254'],
    ['documentation', '192.0.2.1'],
    ['benchmarking', '198.19.0.1'],
    ['multicast', '224.0.0.1'],
    ['reserved', '240.0.0.1'],
    ['broadcast', '255.255.255.255'],
    ['IPv6 loopback', '::1'],
    ['IPv6 unspecified', '::'],
    ['IPv6 unique local', 'fd00::1'],
    ['IPv6 unique local fc', 'fc00::1'],
    ['IPv6 link-local', 'fe80::1'],
    ['IPv6 multicast', 'ff02::1'],
    ['IPv6 documentation', '2001:db8::1'],
    ['Teredo', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
    ['IPv4-mapped loopback, hex form', '::ffff:7f00:1'],
    ['IPv4-mapped private', '::ffff:10.0.0.1'],
    ['IPv4-mapped metadata', '::ffff:a9fe:a9fe'],
    ['IPv4-compatible loopback', '::127.0.0.1'],
    ['NAT64 of a private address', '64:ff9b::a00:1'],
    ['6to4 of a private address', '2002:7f00:1::'],
    ['6to4 of metadata', '2002:a9fe:a9fe::1'],
    ['site-local', 'fec0::1'],
    ['not an address', 'example.org'],
    ['octal-looking', '0177.0.0.1'],
    ['zone id', 'fe80::1%eth0'],
  ])('refuses %s (%s)', (_name, address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('isCimdClientId', () => {
  it('accepts https URLs with a path and refuses the rest', () => {
    expect(isCimdClientId('https://claude.ai/oauth/client.json')).toBe(true);
    expect(isCimdClientId('https://example.org:8443/a/b')).toBe(true);
    for (const bad of ['https://example.org', 'https://example.org/', 'http://example.org/x', 'https://u:p@example.org/x', 'https://example.org/x#frag', 'https://example.org/a/../b', 'not a url', 'cp-123']) {
      expect(isCimdClientId(bad), bad).toBe(false);
    }
  });
});

describe('fetchClientMetadata', () => {
  it.each([
    ['plain http', 'http://example.org/client.json'],
    ['IPv4 loopback literal', 'https://127.0.0.1/client.json'],
    ['metadata service literal', 'https://169.254.169.254/latest'],
    ['IPv6 loopback literal', 'https://[::1]/client.json'],
    ['IPv4-mapped literal', 'https://[::ffff:127.0.0.1]/client.json'],
    ['not a URL', 'nonsense'],
  ])('refuses %s without connecting', async (_name, url) => {
    await expect(fetchClientMetadata(url)).rejects.toThrow();
  });

  it('refuses a hostname that resolves to a loopback address (checked at connect time, via the lookup)', async () => {
    await expect(fetchClientMetadata('https://localhost:9/client.json')).rejects.toThrow(/public address/);
  });

  it('the lookup rejects names resolving to private addresses and passes public IP literals through', async () => {
    const lookup = (host: string, options: object) =>
      new Promise<{ error: Error | null; address: unknown }>((resolve) => publicOnlyLookup(host, options as never, ((error: Error | null, address: unknown) => resolve({ error, address })) as never));
    expect((await lookup('localhost', {})).error).toBeInstanceOf(Error);
    expect((await lookup('localhost', { all: true })).error).toBeInstanceOf(Error);
    const ok = await lookup('8.8.8.8', {});
    expect(ok.error).toBeNull();
    expect(ok.address).toBe('8.8.8.8');
  });

  it('documents the size cap', () => {
    expect(CIMD_MAX_BYTES).toBe(10 * 1024);
  });
});
