export type MediaFormat = "mp4" | "webm" | "hls" | "dash";

export const FORMAT_LABEL: Record<MediaFormat, string> = {
  mp4: "MP4",
  webm: "WebM",
  hls: "HLS",
  dash: "DASH",
};

export const MIME_BY_FORMAT: Record<MediaFormat, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  hls: "application/vnd.apple.mpegurl",
  dash: "application/dash+xml",
};

const FORMAT_BY_MIME: Record<string, MediaFormat> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "application/vnd.apple.mpegurl": "hls",
  "application/x-mpegurl": "hls",
  "application/mpegurl": "hls",
  "audio/mpegurl": "hls",
  "audio/x-mpegurl": "hls",
  "application/dash+xml": "dash",
};

const FORMAT_BY_EXTENSION: Record<string, MediaFormat> = {
  mp4: "mp4",
  webm: "webm",
  m3u8: "hls",
  mpd: "dash",
};

// Media-like extensions we can reject before making a network request.
const UNSUPPORTED_EXTENSIONS = new Set([
  "avi",
  "mkv",
  "mov",
  "m4v",
  "flv",
  "wmv",
  "mpg",
  "mpeg",
  "ts",
  "m2ts",
  "3gp",
  "ogg",
  "ogv",
  "m3u",
  "mp3",
  "m4a",
  "aac",
  "wav",
  "flac",
  "opus",
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "svg",
  "html",
  "htm",
  "js",
  "mjs",
  "json",
  "txt",
  "xml",
  "pdf",
  "zip",
  "rar",
  "exe",
]);

/** Returns the lower-cased, parameter-free MIME type, or an empty string. */
export function normalizeContentType(value: string | null | undefined): string {
  return (value ?? "").split(";")[0].trim().toLowerCase();
}

export function formatFromMime(contentType: string | null | undefined): MediaFormat | null {
  return FORMAT_BY_MIME[normalizeContentType(contentType)] ?? null;
}

/** Returns the last path extension, lower-cased, without the dot. */
export function extensionFromPath(pathname: string): string {
  const lastSegment = pathname.split("/").pop() ?? "";
  const dot = lastSegment.lastIndexOf(".");
  if (dot <= 0 || dot === lastSegment.length - 1) return "";
  return lastSegment.slice(dot + 1).toLowerCase();
}

export function formatFromExtension(pathname: string): MediaFormat | null {
  return FORMAT_BY_EXTENSION[extensionFromPath(pathname)] ?? null;
}

export function isUnsupportedExtension(pathname: string): boolean {
  const extension = extensionFromPath(pathname);
  return extension !== "" && UNSUPPORTED_EXTENSIONS.has(extension);
}

export function acceptsRangesHeader(value: string | null | undefined): boolean | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  return value.toLowerCase().includes("bytes");
}

export function parseContentLength(value: string | null | undefined): number | null {
  if (!value || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Formats seconds as m:ss or h:mm:ss. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatBitrate(bitsPerSecond: number | null | undefined): string {
  if (bitsPerSecond === null || bitsPerSecond === undefined || !Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) {
    return "";
  }
  if (bitsPerSecond >= 1_000_000) return `${(bitsPerSecond / 1_000_000).toFixed(1)} Mbps`;
  return `${Math.round(bitsPerSecond / 1000)} kbps`;
}

export function formatResolution(width: number | null | undefined, height: number | null | undefined): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  return `${Math.round(width)} × ${Math.round(height)}`;
}
