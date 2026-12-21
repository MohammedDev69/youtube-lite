import { errorCodeFromPayload, type MediaErrorCode } from "./media-errors";
import type { MediaMetadata } from "./inspect";

export type InspectOutcome = { ok: true; metadata: MediaMetadata } | { ok: false; code: MediaErrorCode };

const REQUEST_TIMEOUT_MS = 12_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isMediaMetadata(value: unknown): value is MediaMetadata {
  if (!isRecord(value)) return false;
  return (
    typeof value.requestedUrl === "string" &&
    typeof value.url === "string" &&
    typeof value.host === "string" &&
    (value.format === "mp4" || value.format === "webm" || value.format === "hls") &&
    typeof value.mimeType === "string" &&
    isNullableFiniteNumber(value.sizeBytes) &&
    (value.acceptsRanges === null || typeof value.acceptsRanges === "boolean")
  );
}

/**
 * Asks the same-origin inspect endpoint for metadata. This does not fetch any
 * media; playback always happens directly between the browser and the host.
 */
export async function requestMediaInspection(url: string): Promise<InspectOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch("/api/media/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      cache: "no-store",
      signal: controller.signal,
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (response.ok && isRecord(payload) && payload.ok === true && isMediaMetadata(payload.metadata)) {
      return { ok: true, metadata: payload.metadata };
    }
    if (isRecord(payload) && payload.ok === false) {
      return { ok: false, code: errorCodeFromPayload(payload) };
    }
    if (response.status === 429) return { ok: false, code: "RATE_LIMITED" };
    return { ok: false, code: "INTERNAL_ERROR" };
  } catch {
    return { ok: false, code: "NETWORK_ERROR" };
  } finally {
    clearTimeout(timer);
  }
}
