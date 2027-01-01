/**
 * The one definition of "is this host private?" in this repository: an outgoing request never goes to one.
 * Import it; do not write the check again. test/private-host.test.mts finds copies and runs every place that
 * asks on the list of hosts in test/fixtures/private-hosts.json.
 *
 * Refused: loopback, private, link-local, shared (100.64/10), metadata, multicast and reserved addresses, the same
 * addresses inside an IPv6 one, `localhost`, and names under `.localhost`, `.local` and `.internal`.
 * Takes `URL.hostname`, a host as somebody wrote it, or an address that a name resolved to. What is no host is refused.
 *
 * It cannot see that a public name leads to a private address: whoever connects asks again with the resolved address,
 * and with each address of a redirect (src/fetch-checked.mts). It imports nothing, so browser code can use it too.
 */
export function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const bare = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/\.$/, '');
  if (bare === '' || /[\s/\\?#@]/.test(bare) || bare.startsWith('.') || bare.endsWith('.')) return true;
  let host: string;
  try {
    // The URL parser brings every spelling of an address (`0x7f.1`, `2130706433`, `::ffff:127.0.0.1`) into one.
    host = new URL(bare.includes(':') ? `https://[${bare}]/` : `https://${bare}/`).hostname;
  } catch {
    return true;
  }
  if (host.startsWith('[')) return isPrivateIpv6(ipv6Groups(host.slice(1, -1)));
  if (/^\d+(?:\.\d+){3}$/.test(host)) return isPrivateIpv4(host.split('.').map(Number));
  return /(?:^|\.)(?:localhost|local|internal)$/.test(host) || host === 'localhost.localdomain';
}

function isPrivateIpv4([a, b]: readonly number[]): boolean {
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

/** The eight groups of an IPv6 address as the URL parser spells it. */
function ipv6Groups(address: string): number[] {
  const [head, tail] = address.split('::').map((half) => (half === '' ? [] : half.split(':').map((group) => Number.parseInt(group, 16))));
  return tail === undefined ? head : [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

function isPrivateIpv6(g: readonly number[]): boolean {
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  // Unique local fc00::/7, link-local fe80::/10 and the old site-local fec0::/10, multicast ff00::/8, discard 100::/64.
  if ((g[0] & 0xfe00) === 0xfc00 || g[0] >= 0xfe80 || (g[0] === 0x100 && zero(1, 4))) return true;
  // An IPv4 address inside: `::a.b.c.d` (also `::` and `::1`), mapped `::ffff:`, `::ffff:0:`, NAT64 `64:ff9b::`, 6to4 `2002:`.
  const inside = g[0] === 0x2002 ? g.slice(1, 3)
    : (zero(0, 5) && (g[5] === 0 || g[5] === 0xffff)) || (zero(0, 4) && g[4] === 0xffff && g[5] === 0) || (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) ? g.slice(6)
      : null;
  return inside !== null && isPrivateIpv4(inside.flatMap((x) => [x >> 8, x & 255]));
}
