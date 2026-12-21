import type { MediaFormat } from "./media-format";
import { validateMediaUrl, type UrlValidationErrorCode } from "./url-validation";
import { parseYouTubeUrl, type YouTubeTarget } from "./youtube";

export type MediaInputErrorCode = UrlValidationErrorCode | "YOUTUBE_LINK_UNSUPPORTED";

export type MediaInputClassification =
  | { kind: "empty" }
  | { kind: "youtube"; target: YouTubeTarget; canonicalUrl: string }
  | { kind: "direct"; format: MediaFormat | null; canonicalUrl: string; hostname: string }
  | { kind: "unsupported"; code: MediaInputErrorCode };

/**
 * Classifies raw input into the product's source classes: a YouTube video link,
 * an authorized direct media/HLS link, empty, or unsupported. Pure and network-free;
 * the inspect API still re-validates direct links on submit.
 */
export function classifyMediaInput(input: string, allowedHosts: readonly string[]): MediaInputClassification {
  if (input.trim() === "") return { kind: "empty" };

  const youtube = parseYouTubeUrl(input);
  if (youtube.ok) return { kind: "youtube", target: youtube.target, canonicalUrl: youtube.canonicalUrl };
  if (youtube.reason === "invalid-youtube") return { kind: "unsupported", code: "YOUTUBE_LINK_UNSUPPORTED" };

  const direct = validateMediaUrl(input, allowedHosts);
  if (direct.ok) {
    return { kind: "direct", format: direct.formatHint, canonicalUrl: direct.canonicalUrl, hostname: direct.hostname };
  }
  return { kind: "unsupported", code: direct.code };
}

/** Short label shown in the URL console so the detected source class is explicit. */
export function describeMediaInput(classification: MediaInputClassification): string | null {
  switch (classification.kind) {
    case "empty":
      return null;
    case "youtube":
      return "YouTube video";
    case "direct":
      if (classification.format === "mp4") return "Direct MP4";
      if (classification.format === "webm") return "Direct WebM";
      if (classification.format === "hls") return "HLS playlist";
      return "Direct media link";
    case "unsupported":
      if (classification.code === "YOUTUBE_LINK_UNSUPPORTED") return "Not a YouTube video";
      if (classification.code === "HOST_NOT_ALLOWED") return "Host not allowed";
      if (classification.code === "UNSUPPORTED_PROTOCOL") return "HTTPS only";
      return "Unsupported link";
  }
}
