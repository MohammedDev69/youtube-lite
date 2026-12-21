import type { MediaErrorCode } from "./media-errors";
import {
  acceptsRangesHeader,
  formatFromMime,
  normalizeContentType,
  parseContentLength,
  type MediaFormat,
} from "./media-format";
import { resolvePublicTarget, type LookupAll } from "./ssrf";
import { validateMediaUrl } from "./url-validation";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const HEAD_FALLBACK_STATUSES = new Set([405, 501]);
const USER_AGENT = "YouTubeLite/1.0 (media metadata check)";

export const INSPECT_TIMEOUT_MS = 8_000;
export const MAX_REDIRECTS = 3;

export interface MediaMetadata {
  /** Canonical URL the user submitted. */
  requestedUrl: string;
  /** Canonical URL after allowed redirects. Use this for playback. */
  url: string;
  host: string;
  format: MediaFormat;
  mimeType: string;
  /** Byte size for progressive files. Always null for HLS manifests. */
  sizeBytes: number | null;
  /** Whether the server advertises byte-range support. Null when unknown or HLS. */
  acceptsRanges: boolean | null;
}

export type InspectResult = { ok: true; metadata: MediaMetadata } | { ok: false; code: MediaErrorCode };

export interface InspectOptions {
  allowedHosts: readonly string[];
  fetchImpl?: typeof fetch;
  lookup?: LookupAll;
  timeoutMs?: number;
  maxRedirects?: number;
}

interface ResolvedRequest {
  ok: true;
  response: Response;
  finalUrl: string;
}
type RequestResult = ResolvedRequest | { ok: false; code: MediaErrorCode };

function httpErrorCode(status: number): MediaErrorCode {
  if (status === 401 || status === 403 || status === 410) return "LINK_EXPIRED";
  if (status === 404) return "MEDIA_NOT_FOUND";
  if (status === 504) return "UPSTREAM_TIMEOUT";
  return "MEDIA_UNAVAILABLE";
}

function discardBody(response: Response): void {
  // Cancel instead of reading, so a fallback GET never downloads the media file.
  void response.body?.cancel().catch(() => undefined);
}

/**
 * Checks a user-supplied URL against the allowlist, resolves its hostname, and
 * asks the media server for headers only (HEAD, or a one-byte ranged GET when
 * HEAD is not implemented). It never buffers or returns media bytes.
 */
export async function inspectMediaUrl(rawUrl: string, options: InspectOptions): Promise<InspectResult> {
  const validation = validateMediaUrl(rawUrl, options.allowedHosts);
  if (!validation.ok) return { ok: false, code: validation.code };

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const lookup = options.lookup;
  const timeoutMs = options.timeoutMs ?? INSPECT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;

  const currentUrl = validation.url;
  const requestedUrl = validation.canonicalUrl;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const requestWithRedirects = async (method: "HEAD" | "GET", extraHeaders: Record<string, string> = {}): Promise<RequestResult> => {
    let target = currentUrl;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      // Every hop is checked against the allowlist and public-IP rules before it is fetched.
      if (hop > 0) {
        const redirectValidation = validateMediaUrl(target.toString(), options.allowedHosts);
        if (!redirectValidation.ok) return { ok: false, code: redirectValidation.code };
        target = redirectValidation.url;
      }

      const targetCheck = await resolvePublicTarget(target.hostname, lookup);
      if (!targetCheck.ok) {
        return { ok: false, code: targetCheck.reason === "private" ? "UNSAFE_TARGET" : "UPSTREAM_UNREACHABLE" };
      }

      let response: Response;
      try {
        response = await fetchImpl(target.toString(), {
          method,
          redirect: "manual",
          cache: "no-store",
          signal: controller.signal,
          headers: {
            Accept: "application/vnd.apple.mpegurl, application/x-mpegURL, application/dash+xml, video/mp4, video/webm, */*;q=0.1",
            "User-Agent": USER_AGENT,
            ...extraHeaders,
          },
        });
      } catch (error) {
        if (timedOut || (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))) {
          return { ok: false, code: "UPSTREAM_TIMEOUT" };
        }
        return { ok: false, code: "UPSTREAM_UNREACHABLE" };
      }

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        if (!location) {
          discardBody(response);
          return { ok: false, code: "MEDIA_UNAVAILABLE" };
        }
        try {
          target = new URL(location, target);
        } catch {
          discardBody(response);
          return { ok: false, code: "MEDIA_UNAVAILABLE" };
        }
        discardBody(response);
        if (hop === maxRedirects) return { ok: false, code: "UPSTREAM_UNREACHABLE" };
        continue;
      }

      return { ok: true, response, finalUrl: target.toString() };
    }

    return { ok: false, code: "UPSTREAM_UNREACHABLE" };
  };

  try {
    let result = await requestWithRedirects("HEAD");
    if (!result.ok) return { ok: false, code: result.code };

    let rangedProbe = false;
    let probeStatus: number | null = null;

    if (HEAD_FALLBACK_STATUSES.has(result.response.status)) {
      // Some servers reject HEAD. A Range: bytes=0-0 GET fetches at most one byte.
      discardBody(result.response);
      result = await requestWithRedirects("GET", { Range: "bytes=0-0", "Accept-Encoding": "identity" });
      if (!result.ok) return { ok: false, code: result.code };
      rangedProbe = true;
      probeStatus = result.response.status;
    }

    const { response } = result;
    discardBody(response);

    const status = response.status;
    if (status < 200 || status >= 300) return { ok: false, code: httpErrorCode(status) };

    const contentType = normalizeContentType(response.headers.get("content-type"));
    const format = formatFromMime(contentType);
    if (!format) return { ok: false, code: "UNSUPPORTED_FORMAT" };

    let acceptsRanges: boolean | null = null;
    if (format === "hls" || format === "dash") {
      acceptsRanges = null;
    } else if (rangedProbe) {
      acceptsRanges = probeStatus === 206 ? true : probeStatus === 200 ? false : null;
    } else {
      acceptsRanges = acceptsRangesHeader(response.headers.get("accept-ranges"));
    }

    const host = new URL(result.finalUrl).hostname;
    const metadata: MediaMetadata = {
      requestedUrl,
      url: result.finalUrl,
      host,
      format,
      mimeType: contentType,
      sizeBytes: format === "hls" || format === "dash" ? null : parseContentLength(response.headers.get("content-length")),
      acceptsRanges,
    };

    return { ok: true, metadata };
  } finally {
    clearTimeout(timer);
  }
}
