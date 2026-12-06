import { isIP } from 'node:net';

/**
 * SSRF guard for Client ID Metadata Document fetches: true only for globally routable unicast addresses.
 * An allowlist for IPv6 (2000::/3 minus special-purpose blocks) and a denylist of reserved blocks for IPv4.
 */

type V4Block = readonly [base: string, prefix: number];

const V4_RESERVED: V4Block[] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // deprecated 6to4 relay
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, incl. broadcast
];

function parseV4(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

const inV4Block = (value: number, [base, prefix]: V4Block): boolean => {
  const size = 2 ** (32 - prefix);
  const start = parseV4(base)!;
  return value >= start && value < start + size;
};

const isPublicV4Number = (value: number): boolean => !V4_RESERVED.some((block) => inV4Block(value, block));

/** Eight 16-bit groups, or null when the text is not a valid IPv6 address. */
function parseV6(address: string): number[] | null {
  let text = address;
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseV4(tail);
    if (v4 === null) return null;
    text = `${text.slice(0, lastColon + 1)}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const groups = (part: string) => (part === '' ? [] : part.split(':'));
  const head = groups(halves[0]!);
  const rest = halves.length === 2 ? groups(halves[1]!) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...(halves.length === 2 ? Array<string>(missing).fill('0') : []), ...rest];
  const numbers = all.map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN));
  return numbers.some(Number.isNaN) ? null : numbers;
}

const v4FromGroups = (high: number, low: number) => high * 65536 + low;

function isPublicV6(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number];
  // IPv4-mapped (::ffff:a.b.c.d) and the deprecated IPv4-compatible (::a.b.c.d): judged by the embedded address
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) return isPublicV4Number(v4FromGroups(g6, g7));
  // NAT64 well-known prefix 64:ff9b::/96 translates to the embedded IPv4 address
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return isPublicV4Number(v4FromGroups(g6, g7));
  // Only global unicast 2000::/3 is routable on the internet
  if (g0 < 0x2000 || g0 > 0x3fff) return false;
  if (g0 === 0x2001 && g1 < 0x200) return false; // 2001::/23 protocol assignments (Teredo, benchmarking, ORCHID …)
  if (g0 === 0x2001 && g1 === 0xdb8) return false; // documentation
  if (g0 === 0x2002) return isPublicV4Number(v4FromGroups(g1, g2)); // 6to4 embeds the IPv4 address
  if (g0 === 0x3fff && g1 < 0x1000) return false; // documentation (RFC 9637)
  return true;
}

/** True when `address` (IPv4 or IPv6 literal, no brackets, no zone id) is a public unicast address. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPublicV4Number(parseV4(address)!);
  if (version === 6) {
    const groups = parseV6(address);
    return groups !== null && isPublicV6(groups);
  }
  return false;
}
