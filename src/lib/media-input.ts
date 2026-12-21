import { detectHostedSource, type HostedProvider } from "./hosted-sources";
import type { MediaFormat } from "./media-format";
import { validateMediaUrl, type UrlValidationErrorCode } from "./url-validation";
import { parseYouTubeUrl, type YouTubeTarget } from "./youtube";

export type MediaInputErrorCode = UrlValidationErrorCode | "YOUTUBE_LINK_UNSUPPORTED";

export type MediaInputClassification =
  | { kind: "empty" }
  | { kind: "youtube"; target: YouTubeTarget; canonicalUrl: string }
  | {
      kind: "hosted";
      provider: HostedProvider;
      providerLabel: string;
      format: MediaFormat;
      playbackUrl: string;
      canonicalUrl: string;
    }
  | { kind: "direct"; format: MediaFormat | null; canonicalUrl: string; hostname: string }
  | { kind: "unsupported"; code: MediaInputErrorCode };

/**
 * Classifies raw input into the product's source classes: a YouTube video link,
 * a recognized hosted provider, an authorized direct media/HLS/DASH link, empty,
 * or unsupported. Pure and network-free; the resolve API still re-validates
 * every source on the server before playback.
 */
export function classifyMediaInput(
  input: string,
  allowedHosts: readonly string[],
  hostedBases: { s3PublicBaseUrls?: readonly string[]; r2PublicBaseUrls?: readonly string[] } = {},
): MediaInputClassification {
  if (input.trim() === "") return { kind: "empty" };

  const youtube = parseYouTubeUrl(input);
  if (youtube.ok) return { kind: "youtube", target: youtube.target, canonicalUrl: youtube.canonicalUrl };
  if (youtube.reason === "invalid-youtube") return { kind: "unsupported", code: "YOUTUBE_LINK_UNSUPPORTED" };

  const hosted = detectHostedSource(input, hostedBases);
  if (hosted) {
    const direct = validateMediaUrl(input, allowedHosts);
    return {
      kind: "hosted",
      provider: hosted.provider,
      providerLabel: hosted.providerLabel,
      format: hosted.format,
      playbackUrl: hosted.playbackUrl,
      canonicalUrl: direct.ok ? direct.canonicalUrl : input.trim(),
    };
  }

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
      return "YouTube — metadata only";
    case "hosted":
      return `${classification.providerLabel} ${classification.format.toUpperCase()}`;
    case "direct":
      if (classification.format === "mp4") return "Direct MP4";
      if (classification.format === "webm") return "Direct WebM";
      if (classification.format === "hls") return "HLS playlist";
      if (classification.format === "dash") return "DASH manifest";
      return "Direct media link";
    case "unsupported":
      if (classification.code === "YOUTUBE_LINK_UNSUPPORTED") return "Not a YouTube video";
      if (classification.code === "HOST_NOT_ALLOWED") return "Host not allowed";
      if (classification.code === "UNSUPPORTED_PROTOCOL") return "HTTPS only";
      return "Unsupported link";
  }
}