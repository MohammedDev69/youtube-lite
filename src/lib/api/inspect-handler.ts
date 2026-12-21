import { errorBody, type MediaErrorCode } from "../media-errors";
import type { InspectResult, MediaMetadata } from "../inspect";
import type { FixedWindowRateLimiter } from "../rate-limit";

export const MAX_REQUEST_BYTES = 2_048;
export const INSPECT_RATE_LIMIT = 30;
export const INSPECT_RATE_WINDOW_MS = 60_000;

export interface InspectHandlerDeps {
  inspect: (url: string) => Promise<InspectResult>;
  rateLimiter: FixedWindowRateLimiter;
  now?: () => number;
}

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function jsonResponse(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE_HEADERS, ...extraHeaders } });
}

function errorResponse(code: MediaErrorCode, status: number, extraHeaders: Record<string, string> = {}): Response {
  return jsonResponse(errorBody(code), status, extraHeaders);
}

export function httpStatusForError(code: MediaErrorCode): number {
  switch (code) {
    case "HOST_NOT_ALLOWED":
      return 403;
    case "UNSUPPORTED_FORMAT":
      return 415;
    case "MEDIA_NOT_FOUND":
      return 404;
    case "LINK_EXPIRED":
      return 410;
    case "RATE_LIMITED":
      return 429;
    case "UPSTREAM_TIMEOUT":
      return 504;
    case "UPSTREAM_UNREACHABLE":
    case "MEDIA_UNAVAILABLE":
      return 502;
    case "INTERNAL_ERROR":
      return 500;
    default:
      return 400;
  }
}

function clientKey(request: Request): string {
  // Used only as a rate-limit bucket, never for authorization. A spoofed header
  // can at worst move a caller into another bucket on a single instance.
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first) return first.slice(0, 100);
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 100) : "anonymous";
}

/**
 * Creates the POST handler for /api/media/inspect. The endpoint never proxies
 * media; it only returns validated metadata for allowlisted URLs.
 */
export function createInspectHandler(deps: InspectHandlerDeps): (request: Request) => Promise<Response> {
  return async function handleInspect(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return errorResponse("INVALID_REQUEST", 405, { Allow: "POST" });
    }

    const now = deps.now ?? Date.now;
    const limit = deps.rateLimiter.check(clientKey(request), now());
    if (!limit.allowed) {
      return errorResponse("RATE_LIMITED", 429, {
        "Retry-After": String(limit.retryAfterSeconds),
        "X-RateLimit-Remaining": "0",
      });
    }

    const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      return errorResponse("INVALID_REQUEST", 415);
    }

    const declaredLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
      return errorResponse("INVALID_REQUEST", 413);
    }

    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return errorResponse("INVALID_REQUEST", 400);
    }
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return errorResponse("INVALID_REQUEST", 413);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return errorResponse("INVALID_REQUEST", 400);
    }

    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      return errorResponse("INVALID_REQUEST", 400);
    }
    const url = (payload as { url?: unknown }).url;
    if (typeof url !== "string") {
      return errorResponse("INVALID_REQUEST", 400);
    }

    let result: InspectResult;
    try {
      result = await deps.inspect(url);
    } catch {
      return errorResponse("INTERNAL_ERROR", 500);
    }

    if (!result.ok) return errorResponse(result.code, httpStatusForError(result.code));

    const body: { ok: true; metadata: MediaMetadata } = { ok: true, metadata: result.metadata };
    return jsonResponse(body, 200);
  };
}
