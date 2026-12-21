import net from "node:net";

const IPV4_BLOCKS: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8], // 0.0.0.0/8 unspecified / this-network
  [0x0a000000, 8], // 10.0.0.0/8
  [0x64400000, 10], // 100.64.0.0/10 CGNAT
  [0x7f000000, 8], // 127.0.0.0/8 loopback
  [0xa9fe0000, 16], // 169.254.0.0/16 link-local + cloud metadata
  [0xac100000, 12], // 172.16.0.0/12
  [0xc0000000, 24], // 192.0.0.0/24 IETF protocol assignments
  [0xc0000200, 24], // 192.0.2.0/24 TEST-NET-1
  [0xc0586300, 24], // 192.88.99.0/24 6to4 relay anycast
  [0xc0a80000, 16], // 192.168.0.0/16
  [0xc6120000, 15], // 198.18.0.0/15 benchmarking
  [0xc6336400, 24], // 198.51.100.0/24 TEST-NET-2
  [0xcb007100, 24], // 203.0.113.0/24 TEST-NET-3
  [0xe0000000, 4], // 224.0.0.0/4 multicast
  [0xf0000000, 4], // 240.0.0.0/4 reserved + broadcast
];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) + octet;
  }
  return value >>> 0;
}

function inCidr4(ipInt: number, base: number, prefix: number): boolean {
  if (prefix === 0) return true;
  const mask = prefix === 32 ? 0xffffffff : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (base & mask);
}

export function isBlockedIPv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return true;
  return IPV4_BLOCKS.some(([base, prefix]) => inCidr4(value, base, prefix));
}

function parseIPv6(ip: string): Uint8Array | null {
  const trimmed = ip.trim().toLowerCase();
  if (!trimmed.includes(":")) return null;

  let head = trimmed;
  let ipv4Tail: number[] | null = null;
  const lastColon = trimmed.lastIndexOf(":");
  const maybeV4 = trimmed.slice(lastColon + 1);
  if (maybeV4.includes(".")) {
    const v4 = ipv4ToInt(maybeV4);
    if (v4 === null) return null;
    ipv4Tail = [(v4 >>> 24) & 255, (v4 >>> 16) & 255, (v4 >>> 8) & 255, v4 & 255];
    head = trimmed.slice(0, lastColon + 1) + "0:0";
  }

  const halves = head.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const groups = side.split(":");
    const out: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };

  const left = parseSide(halves[0] ?? "");
  const right = halves.length === 2 ? parseSide(halves[1] ?? "") : [];
  if (!left || !right) return null;

  const fill = 8 - left.length - right.length;
  if (halves.length === 1) {
    if (left.length !== 8) return null;
  } else if (fill < 0) {
    return null;
  }

  const groups =
    halves.length === 1 ? left : [...left, ...Array(fill).fill(0), ...right];
  if (groups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const group = groups[i] ?? 0;
    bytes[i * 2] = (group >> 8) & 255;
    bytes[i * 2 + 1] = group & 255;
  }

  if (ipv4Tail) {
    bytes[12] = ipv4Tail[0] ?? 0;
    bytes[13] = ipv4Tail[1] ?? 0;
    bytes[14] = ipv4Tail[2] ?? 0;
    bytes[15] = ipv4Tail[3] ?? 0;
  }

  return bytes;
}

function ipv4FromMapped(bytes: Uint8Array): string | null {
  const isMapped =
    bytes[0] === 0 &&
    bytes[1] === 0 &&
    bytes[2] === 0 &&
    bytes[3] === 0 &&
    bytes[4] === 0 &&
    bytes[5] === 0 &&
    bytes[6] === 0 &&
    bytes[7] === 0 &&
    bytes[8] === 0 &&
    bytes[9] === 0 &&
    bytes[10] === 0xff &&
    bytes[11] === 0xff;
  const isCompat =
    bytes[0] === 0 &&
    bytes[1] === 0 &&
    bytes[2] === 0 &&
    bytes[3] === 0 &&
    bytes[4] === 0 &&
    bytes[5] === 0 &&
    bytes[6] === 0 &&
    bytes[7] === 0 &&
    bytes[8] === 0 &&
    bytes[9] === 0 &&
    bytes[10] === 0 &&
    bytes[11] === 0 &&
    !(bytes[12] === 0 && bytes[13] === 0 && bytes[14] === 0 && (bytes[15] === 0 || bytes[15] === 1));

  if (!isMapped && !isCompat) return null;
  return `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
}

export function isBlockedIPv6(ip: string): boolean {
  const bytes = parseIPv6(ip);
  if (!bytes) return true;

  const mapped = ipv4FromMapped(bytes);
  if (mapped) return isBlockedIPv4(mapped);

  const allZero = bytes.every((b) => b === 0);
  if (allZero) return true; // ::

  const loopback =
    bytes.slice(0, 15).every((b) => b === 0) && bytes[15] === 1;
  if (loopback) return true; // ::1

  const b0 = bytes[0] ?? 0;
  const b1 = bytes[1] ?? 0;
  const b2 = bytes[2] ?? 0;
  const b3 = bytes[3] ?? 0;
  if ((b0 & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (b0 === 0xfe && (b1 & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (b0 === 0xfe && (b1 & 0xc0) === 0xc0) return true; // fec0::/10 site-local
  if (b0 === 0xff) return true; // ff00::/8 multicast
  // 100::/64 discard-only
  if (b0 === 0x01 && b1 === 0x00 && bytes.slice(2, 8).every((b) => b === 0)) return true;

  // 2001:db8::/32 documentation
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x0d && b3 === 0xb8) {
    return true;
  }

  // Transition / tunnel prefixes that can embed or reach private IPv4 space.
  // 2002::/16 6to4
  if (b0 === 0x20 && b1 === 0x02) return true;
  // 2001::/32 Teredo
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) return true;
  // 64:ff9b::/96 NAT64 well-known prefix and 64:ff9b:1::/48 local-use NAT64
  if (b0 === 0x00 && b1 === 0x64 && b2 === 0xff && b3 === 0x9b) return true;
  // ::ffff:0:0/96 IPv4-translated (SIIT) addresses
  if (
    b0 === 0 &&
    b1 === 0 &&
    bytes[2] === 0 &&
    bytes[3] === 0 &&
    bytes[4] === 0 &&
    bytes[5] === 0 &&
    bytes[6] === 0 &&
    bytes[7] === 0 &&
    bytes[8] === 0xff &&
    bytes[9] === 0xff &&
    bytes[10] === 0 &&
    bytes[11] === 0
  ) {
    return true;
  }

  return false;
}

export function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIPv4(ip);
  if (family === 6) return isBlockedIPv6(ip);
  // Node may present IPv4-mapped addresses that isIP still recognizes; if not, try parse.
  if (ip.includes(":")) return isBlockedIPv6(ip);
  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

export function isBlockedHostname(hostname: string): boolean {
  let end = hostname.length;
  while (end > 0 && hostname[end - 1] === ".") end -= 1; // every trailing dot, without a backtracking regex
  const host = hostname.slice(0, end).toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host)) return true;
  if (host === "arpa" || host.endsWith(".arpa")) return true; // reverse-DNS and home.arpa names
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host.endsWith(".localdomain")) return true;
  return false;
}

export function looksLikeNonCanonicalIp(hostname: string): boolean {
  if (net.isIP(hostname)) return false;
  if (/^\d+$/.test(hostname)) return true; // decimal IPv4, e.g. 2130706433
  if (/^0x[0-9a-f]+$/i.test(hostname)) return true;
  if (/^[\d.]+$/.test(hostname)) return true; // short/octal IPv4 forms
  if (/^0[0-7.]+$/.test(hostname)) return true;
  return false;
}
