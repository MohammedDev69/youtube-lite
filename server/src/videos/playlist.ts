const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;
const SAFE_RENDITION = /^[A-Za-z0-9_-]{1,24}$/;

export function isSafeRendition(name: string): boolean {
  return SAFE_RENDITION.test(name);
}

export function isSafeSegmentName(name: string): boolean {
  return SAFE_SEGMENT.test(name) && !name.includes("..") && name !== "." && name !== "..";
}

function baseName(uri: string): string {
  try {
    const path = new URL(uri, "https://placeholder.invalid/").pathname;
    return decodeURIComponent(path.split("/").filter(Boolean).pop() ?? "");
  } catch {
    return "";
  }
}

function parentName(uri: string): string {
  try {
    const segments = new URL(uri, "https://placeholder.invalid/").pathname.split("/").filter(Boolean);
    return decodeURIComponent(segments[segments.length - 2] ?? "");
  } catch {
    return "";
  }
}

/** Points every variant playlist in an HLS master at this API's streaming route. */
export function rewriteMasterPlaylist(content: string, videoId: string): string {
  return content
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) return line;
      const rendition = parentName(trimmed);
      const file = baseName(trimmed);
      if (!isSafeRendition(rendition) || file !== "index.m3u8") return line.replace(trimmed, "");
      return `/api/videos/${encodeURIComponent(videoId)}/stream/hls/${encodeURIComponent(rendition)}/index.m3u8`;
    })
    .join("\n");
}

/** Points every segment in a media playlist at this API's streaming route. */
export function rewriteMediaPlaylist(content: string, videoId: string, rendition: string): string {
  if (!isSafeRendition(rendition)) throw new Error("Unsafe rendition name");
  return content
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) return line;
      const segment = baseName(trimmed);
      if (!isSafeSegmentName(segment) || !/\.(ts|m4s)$/i.test(segment)) return "";
      return `/api/videos/${encodeURIComponent(videoId)}/stream/hls/${encodeURIComponent(rendition)}/${encodeURIComponent(segment)}`;
    })
    .filter((line) => line !== "")
    .join("\n");
}