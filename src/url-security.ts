import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const CLOUD_METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "instance-data.ec2.internal",
  "instance-data",
]);

const IPV4_NON_PUBLIC_CIDRS = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const;

const IPV6_NON_GLOBAL_CIDRS = [
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
  ["5f00::", 16],
  ["64:ff9b:1::", 48],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const;

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export class HostResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostResolutionError";
  }
}

export interface ResolvedPublicAddress {
  address: string;
  family: number;
}

export type LookupAll = (hostname: string) => Promise<ResolvedPublicAddress[]>;

/**
 * Exceptions to the public-only rule. Holds exact "host:port" pairs, so
 * allowing a local test site does not open up the rest of the network.
 */
export interface UrlPolicy {
  allowedLocalHosts: ReadonlySet<string>;
}

export const PUBLIC_ONLY: UrlPolicy = { allowedLocalHosts: new Set() };

/** Allows one local target, chosen explicitly by the person running the scan. */
export function allowLocalTarget(value: string): UrlPolicy {
  const url = parseHttpUrl(value);
  return { allowedLocalHosts: new Set([hostKey(url)]) };
}

function hostKey(url: URL): string {
  return `${normalizeHostname(url.hostname)}:${url.port || (url.protocol === "https:" ? "443" : "80")}`;
}

function isAllowedLocalHost(url: URL, policy: UrlPolicy): boolean {
  return policy.allowedLocalHosts.has(hostKey(url));
}

/**
 * Parses a user-supplied target and rejects URL forms that must never be
 * navigated to by this scanner. DNS resolution is intentionally performed
 * separately so syntactic validation can run before a browser is launched.
 */
export function parsePublicHttpUrl(value: string, policy: UrlPolicy = PUBLIC_ONLY): URL {
  const url = parseHttpUrl(value);
  if (isAllowedLocalHost(url, policy)) {
    assertNotMetadataHost(url.hostname);
  } else {
    assertPublicHostname(url.hostname);
  }
  return url;
}

function parseHttpUrl(value: string): URL {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new UnsafeUrlError(`Invalid URL: ${value}`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError(
      `Unsupported URL protocol: ${url.protocol || "unknown"}. Only HTTP and HTTPS URLs are allowed.`,
    );
  }

  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs with embedded credentials are not allowed.");
  }

  return url;
}

/** Cloud metadata services stay blocked, also when local targets are allowed. */
function assertNotMetadataHost(hostname: string): void {
  const normalized = normalizeHostname(hostname);
  if (CLOUD_METADATA_HOSTS.has(normalized) || isLinkLocalOrMetadataAddress(normalized)) {
    throw new UnsafeUrlError(`Blocked unsafe host: ${hostname}`);
  }
}

function isLinkLocalOrMetadataAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = parseIpv4(address);
    return value !== undefined && inAnyCidr(value, 32, [["169.254.0.0", 16]]);
  }
  if (family === 6) {
    const bytes = parseIpv6(address);
    if (bytes === undefined) {
      return true;
    }
    const mapped = embeddedIpv4(bytes, "mapped");
    return mapped !== undefined
      ? isLinkLocalOrMetadataAddress(mapped)
      : inAnyCidr(bytesToBigInt(bytes), 128, [["fe80::", 10], ["fd00:ec2::", 32]]);
  }
  return false;
}

/** Rejects literal addresses and names which could route to local services. */
export function assertPublicHostname(hostname: string): void {
  const normalized = normalizeHostname(hostname);

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    CLOUD_METADATA_HOSTS.has(normalized)
  ) {
    throw new UnsafeUrlError(`Blocked unsafe host: ${hostname}`);
  }

  const family = isIP(normalized);
  if (family > 0 && !isPublicIpAddress(normalized, family)) {
    throw new UnsafeUrlError(`Blocked non-public IP address: ${hostname}`);
  }
}

/**
 * Resolves a hostname once and returns only vetted addresses. Callers that make
 * outbound connections must use one of these addresses directly so the
 * browser or socket cannot perform a second, rebinding DNS lookup.
 */
export async function resolvePublicHostname(
  hostname: string,
  lookupAll: LookupAll = systemLookup,
): Promise<ResolvedPublicAddress[]> {
  const normalized = normalizeHostname(hostname);
  assertPublicHostname(normalized);

  const addresses = await lookupHostname(normalized, lookupAll);
  // One private address is enough to reject the host: a later attempt could
  // otherwise fall back to it.
  for (const { address, family } of addresses) {
    if (!isPublicIpAddress(address, family)) {
      throw new UnsafeUrlError(
        `Blocked host ${normalized}: it resolves to non-public address ${address}.`,
      );
    }
  }
  return addresses;
}

/** Returns every vetted address of a URL, taking the policy into account. */
export async function resolveVettedAddresses(
  url: URL,
  policy: UrlPolicy = PUBLIC_ONLY,
  lookupAll: LookupAll = systemLookup,
): Promise<ResolvedPublicAddress[]> {
  if (!isAllowedLocalHost(url, policy)) {
    return resolvePublicHostname(url.hostname, lookupAll);
  }
  assertNotMetadataHost(url.hostname);
  const hostname = normalizeHostname(url.hostname);
  const addresses = await lookupHostname(hostname, lookupAll);
  for (const { address } of addresses) {
    if (isLinkLocalOrMetadataAddress(address)) {
      throw new UnsafeUrlError(`Blocked host ${hostname}: it resolves to ${address}.`);
    }
  }
  return addresses;
}

const systemLookup: LookupAll = (hostname) => lookup(hostname, { all: true, verbatim: true });

async function lookupHostname(
  normalized: string,
  lookupAll: LookupAll,
): Promise<ResolvedPublicAddress[]> {
  const family = isIP(normalized);
  if (family > 0) {
    return [{ address: normalized, family }];
  }

  let addresses: ResolvedPublicAddress[];
  try {
    addresses = await lookupAll(normalized);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new HostResolutionError(`Could not resolve host ${normalized}: ${detail}`);
  }

  if (addresses.length === 0) {
    throw new HostResolutionError(`Could not resolve host ${normalized}.`);
  }

  return addresses;
}

/**
 * Resolves a hostname and requires every returned address to be public. The
 * scanner's outbound proxy also pins one of these vetted addresses per
 * connection, closing the DNS-rebinding gap between validation and connect.
 */
export async function assertPublicDnsResolution(
  url: URL,
  policy: UrlPolicy = PUBLIC_ONLY,
): Promise<void> {
  await resolveVettedAddresses(url, policy);
}

/**
 * The scanner intentionally permits globally routable unicast addresses.
 * Special-use ranges and transition addresses with embedded IPv4 are checked
 * against the underlying IPv4 address as well.
 */
export function isPublicIpAddress(address: string, family = isIP(address)): boolean {
  if (family === 4) {
    const value = parseIpv4(address);
    return value !== undefined && !inAnyCidr(value, 32, IPV4_NON_PUBLIC_CIDRS);
  }

  if (family === 6) {
    const value = parseIpv6(address);
    if (value === undefined) {
      return false;
    }

    const mappedIpv4 = embeddedIpv4(value, "mapped");
    if (mappedIpv4 !== undefined) {
      return isPublicIpAddress(mappedIpv4, 4);
    }

    const nat64Ipv4 = embeddedIpv4(value, "nat64");
    if (nat64Ipv4 !== undefined) {
      return isPublicIpAddress(nat64Ipv4, 4);
    }

    const sixToFourIpv4 = embeddedIpv4(value, "6to4");
    if (sixToFourIpv4 !== undefined) {
      return isPublicIpAddress(sixToFourIpv4, 4);
    }

    const compatibleIpv4 = embeddedIpv4(value, "compatible");
    if (compatibleIpv4 !== undefined) {
      return isPublicIpAddress(compatibleIpv4, 4);
    }

    const number = bytesToBigInt(value);
    const globalUnicast = cidrToBigInt("2000::");
    if (!inCidr(number, globalUnicast, 128, 3)) {
      return false;
    }
    return !inAnyCidr(number, 128, IPV6_NON_GLOBAL_CIDRS);
  }

  return false;
}

function parseIpv4(address: string): bigint | undefined {
  const parts = address.split(".");
  if (!parts.every((part) => /^\d{1,3}$/.test(part))) {
    return undefined;
  }
  const octets = parts.map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return undefined;
  }

  return octets.reduce((value, octet) => (value << 8n) | BigInt(octet), 0n);
}

function parseIpv6(address: string): Uint8Array | undefined {
  const lower = address.toLowerCase();
  if ((lower.match(/::/g) ?? []).length > 1) {
    return undefined;
  }

  let value = lower;
  const ipv4Tail = value.match(/(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (ipv4Tail !== null) {
    const ipv4 = parseIpv4(ipv4Tail[1]);
    if (ipv4 === undefined) {
      return undefined;
    }
    const high = Number((ipv4 >> 16n) & 0xffffn).toString(16);
    const low = Number(ipv4 & 0xffffn).toString(16);
    value = value.slice(0, -ipv4Tail[1].length) + `${high}:${low}`;
  }

  const [leftText, rightText = ""] = value.split("::");
  const left = leftText === "" ? [] : leftText.split(":");
  const right = rightText === "" ? [] : rightText.split(":");
  const hasCompression = value.includes("::");
  const missingGroups = 8 - left.length - right.length;
  if ((!hasCompression && missingGroups !== 0) || (hasCompression && missingGroups < 1)) {
    return undefined;
  }

  const groups = [...left, ...Array.from({ length: missingGroups }, () => "0"), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) {
    return undefined;
  }

  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    const number = Number.parseInt(group, 16);
    bytes[index * 2] = number >> 8;
    bytes[index * 2 + 1] = number & 0xff;
  });
  return bytes;
}

function embeddedIpv4(
  bytes: Uint8Array,
  kind: "mapped" | "nat64" | "6to4" | "compatible",
): string | undefined {
  const prefix = bytesToBigInt(bytes);
  let value: bigint;

  if (kind === "mapped") {
    if (!inCidr(prefix, cidrToBigInt("::ffff:0:0"), 128, 96)) {
      return undefined;
    }
    value = prefix & 0xffff_ffffn;
  } else if (kind === "nat64") {
    if (!inCidr(prefix, cidrToBigInt("64:ff9b::"), 128, 96)) {
      return undefined;
    }
    value = prefix & 0xffff_ffffn;
  } else if (kind === "6to4") {
    if (!inCidr(prefix, cidrToBigInt("2002::"), 128, 16)) {
      return undefined;
    }
    value = (prefix >> 80n) & 0xffff_ffffn;
  } else {
    if (!inCidr(prefix, 0n, 128, 96)) {
      return undefined;
    }
    value = prefix & 0xffff_ffffn;
  }

  return [24n, 16n, 8n, 0n].map((shift) => Number((value >> shift) & 0xffn)).join(".");
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  return bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
}

function cidrToBigInt(address: string): bigint {
  return bytesToBigInt(parseIpv6(address) ?? new Uint8Array(16));
}

function inAnyCidr(
  value: bigint,
  totalBits: number,
  ranges: readonly (readonly [string, number])[],
): boolean {
  return ranges.some(([network, prefix]) => {
    const parsedNetwork = totalBits === 32 ? parseIpv4(network) : cidrToBigInt(network);
    return parsedNetwork !== undefined && inCidr(value, parsedNetwork, totalBits, prefix);
  });
}

function inCidr(value: bigint, network: bigint, totalBits: number, prefix: number): boolean {
  if (prefix === 0) {
    return true;
  }
  const shift = BigInt(totalBits - prefix);
  return (value >> shift) === (network >> shift);
}

function normalizeHostname(hostname: string): string {
  // WHATWG URL keeps brackets around IPv6 hostnames; node:net expects none.
  return hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}
