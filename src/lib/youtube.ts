import { MAX_URL_LENGTH } from "./url-validation";

export interface YouTubeTarget {
  videoId: string;
  startSeconds: number | null;
}

export type YouTubeParseResult =
  | { ok: true; target: YouTubeTarget; canonicalUrl: string }
  | { ok: false; reason: "not-youtube" | "invalid-youtube" };

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const YOUTU_BE_HOSTS = new Set(["youtu.be", "www.youtu.be"]);
const YOUTUBE_HOSTS = new Set([
  ...YOUTU_BE_HOSTS,
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const PATH_PREFIXES = new Set(["shorts", "live", "embed", "v"]);

/** Parses `t` / `start` values like "90", "90s", "1m30s", or "1h2m3s" into seconds. */
export function parseStartSeconds(raw: string | null): number | null {
  if (!raw) return null;
  const value = raw.trim();
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
  }
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(value);
  if (!match || (!match[1] && !match[2] && !match[3])) return null;
  const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

/** True when the input points at a YouTube host, even if it is not a single video. */
export function isYouTubeHost(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed === "" || trimmed.length > MAX_URL_LENGTH || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return false;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return YOUTUBE_HOSTS.has(new URL(candidate).hostname.toLowerCase().replace(/\.$/, ""));
  } catch {
    return false;
  }
}

/**
 * Recognizes single-video YouTube links (watch, youtu.be, Shorts, Live, embed).
 * Returns reason "invalid-youtube" for YouTube pages that are not a single video
 * (playlists, channels, home page) so the UI can explain the problem.
 */
export function parseYouTubeUrl(input: string): YouTubeParseResult {
  const trimmed = input.trim();
  if (trimmed === "" || trimmed.length > MAX_URL_LENGTH || /[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, reason: "not-youtube" };
  }

  // Accept links pasted without a scheme, e.g. "youtu.be/ID" or "www.youtube.com/watch?v=ID".
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, reason: "not-youtube" };
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!YOUTUBE_HOSTS.has(host)) return { ok: false, reason: "not-youtube" };

  // YouTube links are only used for metadata; http:// links are recognized and canonicalized to https.
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.port !== "" || url.username !== "" || url.password !== "") {
    return { ok: false, reason: "invalid-youtube" };
  }

  const segments = url.pathname.split("/").filter(Boolean);
  let videoId: string | null = null;
  if (YOUTU_BE_HOSTS.has(host)) {
    videoId = segments.length === 1 ? segments[0] : null;
  } else if (segments.length === 1 && segments[0] === "watch") {
    videoId = url.searchParams.get("v");
  } else if (segments.length === 2 && PATH_PREFIXES.has(segments[0])) {
    videoId = segments[1];
  }

  if (!videoId || !VIDEO_ID_PATTERN.test(videoId)) return { ok: false, reason: "invalid-youtube" };

  const startSeconds = parseStartSeconds(url.searchParams.get("t") ?? url.searchParams.get("start"));
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}${startSeconds !== null ? `&t=${startSeconds}s` : ""}`;
  return { ok: true, target: { videoId, startSeconds }, canonicalUrl };
}
