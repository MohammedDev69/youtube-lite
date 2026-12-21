export interface YouTubeMetadata {
  title: string;
  authorName: string;
  thumbnailUrl: string | null;
}

const OEMBED_ENDPOINT = "https://www.youtube.com/oembed";
const REQUEST_TIMEOUT_MS = 6_000;
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const MAX_TITLE_LENGTH = 200;
const MAX_AUTHOR_LENGTH = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Fetches official oEmbed metadata (title, channel, thumbnail) for a YouTube
 * video. It runs on the server and never blocks playback: null means details
 * are unavailable (private, removed, offline, timeout).
 */
export async function fetchYouTubeMetadata(videoId: string, signal?: AbortSignal): Promise<YouTubeMetadata | null> {
  if (!VIDEO_ID_PATTERN.test(videoId)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", forwardAbort, { once: true });
  }

  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const url = `${OEMBED_ENDPOINT}?url=${encodeURIComponent(watchUrl)}&format=json`;
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) return null;

    const data: unknown = await response.json();
    if (!isRecord(data)) return null;

    const title = typeof data.title === "string" ? data.title.trim() : "";
    const authorName = typeof data.author_name === "string" ? data.author_name.trim() : "";
    if (title === "") return null;

    const rawThumbnail = typeof data.thumbnail_url === "string" ? data.thumbnail_url.trim() : "";
    const thumbnailUrl =
      rawThumbnail.startsWith("https://") && rawThumbnail.length <= 2048 ? rawThumbnail : null;

    return {
      title: title.slice(0, MAX_TITLE_LENGTH),
      authorName: authorName.slice(0, MAX_AUTHOR_LENGTH),
      thumbnailUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }
}
