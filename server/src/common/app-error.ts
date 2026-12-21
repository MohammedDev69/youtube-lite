import { getErrorCopy, type MediaErrorCode } from "../../../src/lib/media-errors";

export function httpStatusForCode(code: MediaErrorCode): number {
  switch (code) {
    case "EMPTY_URL":
    case "INVALID_URL":
    case "UNSUPPORTED_PROTOCOL":
    case "UNSAFE_TARGET":
    case "INVALID_REQUEST":
    case "YOUTUBE_LINK_UNSUPPORTED":
    case "SUBTITLE_INVALID":
      return 400;
    case "HOST_NOT_ALLOWED":
      return 403;
    case "MEDIA_NOT_FOUND":
    case "VIDEO_NOT_FOUND":
    case "NOT_FOUND":
      return 404;
    case "PLAYBACK_NOT_AVAILABLE":
      return 409;
    case "LINK_EXPIRED":
      return 410;
    case "UNSUPPORTED_FORMAT":
    case "UNSUPPORTED_MEDIA_TYPE":
    case "DASH_UNSUPPORTED":
      return 415;
    case "DURATION_TOO_LONG":
      return 422;
    case "UPLOAD_TOO_LARGE":
      return 413;
    case "RATE_LIMITED":
      return 429;
    case "STORAGE_FAILURE":
      return 503;
    case "UPSTREAM_TIMEOUT":
      return 504;
    case "MEDIA_UNAVAILABLE":
    case "UPSTREAM_UNREACHABLE":
    case "HLS_PLAYBACK_FAILED":
    case "DASH_PLAYBACK_FAILED":
      return 502;
    case "PROCESSING_FAILED":
    case "INTERNAL_ERROR":
    default:
      return 500;
  }
}

/** An expected, user-safe API failure. Internal details never reach the response. */
export class AppError extends Error {
  readonly status: number;
  readonly code: MediaErrorCode;

  constructor(code: MediaErrorCode, message?: string, status?: number) {
    super(message ?? getErrorCopy(code).message);
    this.name = "AppError";
    this.code = code;
    this.status = status ?? httpStatusForCode(code);
  }
}