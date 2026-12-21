import { formatFromExtension, isUnsupportedExtension, type MediaFormat } from "./media-format";
import type { MediaErrorCode } from "./media-errors";

export const MAX_URL_LENGTH = 2048;

export type UrlValidationErrorCode = Extract<
  MediaErrorCode,
  | "EMPTY_URL"
  | "INVALID_URL"
  | "UNSUPPORTED_PROTOCOL"
  | "UNSAFE_TARGET"
  | "HOST_NOT_ALLOWED"
  | "UNSUPPORTED_FORMAT"
>;

export interface UrlValidationSuccess {
  ok: true;
  /** Canonical URL (hash removed, host lower-cased). */
  url: URL;
  canonicalUrl: string;
  hostname: string;
  /** Format implied by the file extension. Null means the server MIME type must decide. */
  formatHint: MediaFormat | null;
}

export interface UrlValidationFailure {
  ok: false;
  code: UrlValidationErrorCode;
}

export type UrlValidationResult = UrlValidationSuccess | UrlValidationFailure;

// Host suffixes that can never be public media hosts, even if misconfigured.
const RESERVED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan", ".localdomain"];
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

export function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

export function isIpLiteral(hostname: string): boolean {
  const host = stripIpv6Brackets(normalizeHostname(hostname));
  if (host.includes(":")) return true;
  if (!IPV4_PATTERN.test(host)) return false;
  return host.split(".").every((part) => Number(part) <= 255);
}

/**
 * A conservative public domain-name check. Rejects single-label hosts, IP
 * literals, reserved local suffixes, and malformed labels.
 */
export function isPublicDomainName(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (host === "" || host.length > 253) return false;
  if (isIpLiteral(host)) return false;
  if (RESERVED_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))) return false;

  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (labels.some((label) => !LABEL_PATTERN.test(label))) return false;

  // A numeric-only TLD is an IP address in disguise.
  const tld = labels[labels.length - 1];
  return !/^\d+$/.test(tld);
}

/**
 * Normalizes one allowlist entry: an exact hostname ("media.example.com") or
 * a subdomain wildcard ("*.example.com"). Returns null for invalid entries.
 */
export function normalizeAllowedHostPattern(entry: string): string | null {
  const raw = entry.trim().toLowerCase().replace(/\.$/, "");
  if (raw === "") return null;

  if (raw.startsWith("*.")) {
    const base = raw.slice(2);
    return isPublicDomainName(base) ? `*.${base}` : null;
  }

  if (raw.includes("*")) return null;
  return isPublicDomainName(raw) ? raw : null;
}

export function isHostAllowed(hostname: string, allowedPatterns: readonly string[]): boolean {
  const host = normalizeHostname(hostname);
  if (host === "") return false;

  return allowedPatterns.some((rawPattern) => {
    const pattern = normalizeHostname(rawPattern);
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1); // ".example.com"
      return host.length > suffix.length && host.endsWith(suffix);
    }
    return host === pattern;
  });
}

/**
 * Validates a user-supplied media URL without making any network request.
 * Only HTTPS URLs on the default port, on an allowlisted public domain, pass.
 */
export function validateMediaUrl(input: string, allowedHosts: readonly string[]): UrlValidationResult {
  const trimmed = input.trim();
  if (trimmed === "") return { ok: false, code: "EMPTY_URL" };
  if (trimmed.length > MAX_URL_LENGTH) return { ok: false, code: "INVALID_URL" };
  // Literal whitespace and control characters are never valid in a URL.
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return { ok: false, code: "INVALID_URL" };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, code: "INVALID_URL" };
  }

  if (url.protocol !== "https:") return { ok: false, code: "UNSUPPORTED_PROTOCOL" };
  // URL normalizes the default HTTPS port (443) to an empty string.
  if (url.port !== "") return { ok: false, code: "UNSAFE_TARGET" };
  if (url.username !== "" || url.password !== "") return { ok: false, code: "UNSAFE_TARGET" };

  const hostname = normalizeHostname(url.hostname);
  if (!isPublicDomainName(hostname)) {
    return { ok: false, code: isIpLiteral(hostname) || hostname === "localhost" ? "UNSAFE_TARGET" : "INVALID_URL" };
  }

  if (!isHostAllowed(hostname, allowedHosts)) return { ok: false, code: "HOST_NOT_ALLOWED" };

  url.hostname = hostname;
  url.hash = "";

  const formatHint = formatFromExtension(url.pathname);
  if (!formatHint && isUnsupportedExtension(url.pathname)) {
    return { ok: false, code: "UNSUPPORTED_FORMAT" };
  }

  return {
    ok: true,
    url,
    canonicalUrl: url.toString(),
    hostname,
    formatHint,
  };
}
