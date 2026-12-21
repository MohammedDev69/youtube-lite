export type MediaErrorCode =
  | "EMPTY_URL"
  | "INVALID_URL"
  | "UNSUPPORTED_PROTOCOL"
  | "UNSAFE_TARGET"
  | "HOST_NOT_ALLOWED"
  | "UNSUPPORTED_FORMAT"
  | "INVALID_REQUEST"
  | "RATE_LIMITED"
  | "MEDIA_NOT_FOUND"
  | "LINK_EXPIRED"
  | "MEDIA_UNAVAILABLE"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_UNREACHABLE"
  | "INTERNAL_ERROR"
  | "CODEC_UNSUPPORTED"
  | "CORS_RESTRICTED"
  | "NETWORK_ERROR"
  | "HLS_UNSUPPORTED"
  | "HLS_PLAYBACK_FAILED"
  | "DRM_UNSUPPORTED"
  | "PLAYBACK_TIMEOUT"
  | "PLAYBACK_BLOCKED"
  | "YOUTUBE_LINK_UNSUPPORTED";

export interface ErrorCopy {
  title: string;
  message: string;
}

export const ERROR_COPY: Record<MediaErrorCode, ErrorCopy> = {
  EMPTY_URL: {
    title: "Paste a video link first",
    message: "Copy a YouTube link or a direct MP4, WebM, or HLS (.m3u8) link and paste it above.",
  },
  INVALID_URL: {
    title: "That link doesn't look right",
    message: "Check for typos and include the full https:// address.",
  },
  UNSUPPORTED_PROTOCOL: {
    title: "Use a secure HTTPS link",
    message: "Only https:// links can be played. http://, javascript:, data:, and file:// links are blocked.",
  },
  UNSAFE_TARGET: {
    title: "That address isn't allowed",
    message: "Use a public domain on the standard HTTPS port, without a username, password, or IP address.",
  },
  HOST_NOT_ALLOWED: {
    title: "This host isn't enabled",
    message:
      "YouTube links always work here. Other links must come from this site's configured media hosts — ask the site operator to allow this domain.",
  },
  UNSUPPORTED_FORMAT: {
    title: "This format isn't supported",
    message: "Paste a YouTube link or a direct MP4, WebM, or HLS (.m3u8) stream. Web pages and other file types can't be played.",
  },
  INVALID_REQUEST: {
    title: "That request wasn't valid",
    message: "Reload the page and try again.",
  },
  RATE_LIMITED: {
    title: "Too many checks at once",
    message: "Wait a moment, then try again.",
  },
  MEDIA_NOT_FOUND: {
    title: "Video not found",
    message: "The media server says this link doesn't exist. Check the address or get a fresh link.",
  },
  LINK_EXPIRED: {
    title: "This link has expired",
    message: "Signed links stop working after a while, or the host may have made this video private. Get a fresh link and try again.",
  },
  MEDIA_UNAVAILABLE: {
    title: "Video unavailable",
    message: "The media server refused the request or is having trouble. Try again shortly or use another source.",
  },
  UPSTREAM_TIMEOUT: {
    title: "The media server didn't respond",
    message: "It took too long to check this link. Try again in a moment.",
  },
  UPSTREAM_UNREACHABLE: {
    title: "Can't reach the media server",
    message: "The host in this link didn't respond. Check the link or your connection and try again.",
  },
  INTERNAL_ERROR: {
    title: "Something went wrong",
    message: "The link couldn't be checked right now. Try again in a moment.",
  },
  CODEC_UNSUPPORTED: {
    title: "Your browser can't decode this video",
    message: "The link works, but this browser lacks a codec it needs. Try an MP4 (H.264/AAC) version or a current browser.",
  },
  CORS_RESTRICTED: {
    title: "The stream host blocked playback",
    message:
      "This host doesn't allow cross-origin playback (CORS) or couldn't be reached. Try a source that permits embedding, or check your connection.",
  },
  NETWORK_ERROR: {
    title: "Connection problem",
    message: "The video couldn't be reached. Check your connection and try again.",
  },
  HLS_UNSUPPORTED: {
    title: "HLS isn't supported in this browser",
    message: "This browser has neither native HLS nor Media Source Extensions. Try a current Chrome, Edge, Firefox, or Safari.",
  },
  HLS_PLAYBACK_FAILED: {
    title: "The HLS stream couldn't play",
    message: "The playlist was found, but the stream failed. It may be offline, malformed, or blocked by its host.",
  },
  DRM_UNSUPPORTED: {
    title: "This stream is protected",
    message: "Encrypted or DRM-protected streams aren't supported by YouTube Lite.",
  },
  PLAYBACK_TIMEOUT: {
    title: "This is taking too long",
    message: "The media server stopped sending data. Check your connection and try again.",
  },
  PLAYBACK_BLOCKED: {
    title: "This video couldn't be loaded",
    message:
      "The link may have expired, the host may block playback on other sites (CORS or hotlink protection), or the browser may not support its codec.",
  },
  YOUTUBE_LINK_UNSUPPORTED: {
    title: "That YouTube link isn't a video",
    message:
      "Paste a link to a single YouTube video, Shorts, or Live stream (for example youtube.com/watch?v=…). Playlists, channels, and home pages can't be played.",
  },
};

export function getErrorCopy(code: MediaErrorCode): ErrorCopy {
  return ERROR_COPY[code] ?? ERROR_COPY.INTERNAL_ERROR;
}

export function isMediaErrorCode(value: unknown): value is MediaErrorCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ERROR_COPY, value);
}

export interface ApiErrorBody {
  ok: false;
  error: {
    code: MediaErrorCode;
    message: string;
  };
}

export function errorBody(code: MediaErrorCode): ApiErrorBody {
  return { ok: false, error: { code, message: getErrorCopy(code).message } };
}

/** Extracts a known error code from an inspect API error payload. */
export function errorCodeFromPayload(payload: unknown): MediaErrorCode {
  if (typeof payload === "object" && payload !== null) {
    const error = (payload as { error?: unknown }).error;
    if (typeof error === "object" && error !== null) {
      const code = (error as { code?: unknown }).code;
      if (isMediaErrorCode(code)) return code;
    }
  }
  return "INTERNAL_ERROR";
}
