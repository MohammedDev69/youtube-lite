import { lookup } from "node:dns/promises";
import { stripIpv6Brackets } from "./url-validation";

export interface DnsAddress {
  address: string;
  family: number;
}

export type LookupAll = (hostname: string) => Promise<DnsAddress[]>;

export const defaultLookup: LookupAll = async (hostname) => lookup(hostname, { all: true, verbatim: true });

function parseIpv4(input: string): number[] | null {
  const parts = input.split(".");
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    // Leading zeros are ambiguous (octal in some resolvers); treat as invalid.
    if (part.length > 1 && part.startsWith("0")) return null;
    const value = Number(part);
    if (value > 255) return null;
    bytes.push(value);
  }
  return bytes;
}

function isPublicIpv4Octets(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127) return false; // this-network, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return false; // link-local
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return false; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay anycast
  if (a === 192 && b === 168) return false; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast and reserved
  return true;
}

function parseIpv6(input: string): number[] | null {
  let address = stripIpv6Brackets(input).toLowerCase();
  const zone = address.indexOf("%");
  if (zone !== -1) address = address.slice(0, zone);
  if (address === "" || !address.includes(":")) return null;

  // Convert a trailing dotted-quad (e.g. ::ffff:127.0.0.1) to two hex groups.
  const lastColon = address.lastIndexOf(":");
  const tail = address.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    address = `${address.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = address.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (part === "") return [];
    const groups: number[] = [];
    for (const group of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      groups.push(parseInt(group, 16));
    }
    return groups;
  };

  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!left || !right) return null;

  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  const bytes: number[] = [];
  for (const group of groups) bytes.push((group >> 8) & 0xff, group & 0xff);
  return bytes;
}

/**
 * True only for globally routable unicast IP addresses. Anything loopback,
 * private, link-local, multicast, documentation-only, or unrecognized is
 * treated as unsafe.
 */
export function isPublicIp(rawAddress: string): boolean {
  const raw = rawAddress.trim();
  if (raw === "") return false;

  if (!raw.includes(":")) {
    const octets = parseIpv4(raw);
    return octets ? isPublicIpv4Octets(octets[0], octets[1], octets[2]) : false;
  }

  const bytes = parseIpv6(raw);
  if (!bytes) return false;

  // IPv4-mapped IPv6 (::ffff:a.b.c.d) is judged by the embedded IPv4 address.
  const mapped = bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (mapped) return isPublicIpv4Octets(bytes[12], bytes[13], bytes[14]);

  // Global unicast lives in 2000::/3. This rejects ::, ::1, fc00::/7, fe80::/10, ff00::/8, etc.
  if ((bytes[0] & 0xe0) !== 0x20) return false;
  // 2001:db8::/32 documentation, 2001::/32 Teredo, 2002::/16 6to4.
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return false;
  // 3fff::/20 documentation prefix.
  if (bytes[0] === 0x3f && bytes[1] === 0xff && (bytes[2] & 0xf0) === 0x00) return false;

  return true;
}

export type PublicTargetResult =
  | { ok: true; addresses: DnsAddress[] }
  | { ok: false; reason: "dns" | "private" };

/**
 * Resolves a hostname and requires every returned address to be public.
 * A hostname resolving to any private address is rejected as a whole.
 */
export async function resolvePublicTarget(hostname: string, lookupFn: LookupAll = defaultLookup): Promise<PublicTargetResult> {
  let addresses: DnsAddress[];
  try {
    addresses = await lookupFn(hostname);
  } catch {
    return { ok: false, reason: "dns" };
  }

  if (!Array.isArray(addresses) || addresses.length === 0) return { ok: false, reason: "dns" };
  if (addresses.some((entry) => !entry || typeof entry.address !== "string" || !isPublicIp(entry.address))) {
    return { ok: false, reason: "private" };
  }
  return { ok: true, addresses };
}
