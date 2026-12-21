import { formatFromExtension, type MediaFormat } from "./media-format";

export type HostedProvider = "mux" | "cloudflare_stream" | "s3" | "r2";

export interface HostedBaseConfig {
  /** Public/CDN base URLs for an S3-compatible bucket, e.g. "https://cdn.example.com". */
  s3PublicBaseUrls?: readonly string[];
  /** Public/CDN base URLs for a Cloudflare R2 bucket. */
  r2PublicBaseUrls?: readonly string[];
}

export interface HostedSourceMatch {
  provider: HostedProvider;
  providerLabel: string;
  format: MediaFormat;
  /**
   * Playback URL derived from the provider's documented URL shape. It is never
   * returned by the API until an inspection request confirms it is real media.
   */
  playbackUrl: string;
  thumbnailUrl: string | null;
}

export const HOSTED_PROVIDER_LABEL: Record<HostedProvider, string> = {
  mux: "Mux",
  cloudflare_stream: "Cloudflare Stream",
  s3: "S3-compatible storage",
  r2: "Cloudflare R2",
};

const MUX_PLAYBACK_ID = /^[A-Za-z0-9_-]{8,64}$/;
const CLOUDFLARE_STREAM_UID = /^[A-Za-z0-9]{16,64}$/;
const CLOUDFLARE_STREAM_HOST = /^customer-[a-z0-9]+\.cloudflarestream\.com$/;

function parseHttpsUrl(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl.trim());
    if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return null;
    return url;
  } catch {
    return null;
  }
}

function baseUrlMatches(url: URL, base: string): boolean {
  let parsedBase: URL;
  try {
    parsedBase = new URL(base);
  } catch {
    return false;
  }
  if (parsedBase.protocol !== "https:") return false;
  const basePath = parsedBase.pathname.replace(/\/+$/, "");
  return url.hostname === parsedBase.hostname && url.pathname.startsWith(`${basePath}/`);
}

/**
 * Recognizes documented hosted-video URL shapes (Mux, Cloudflare Stream) and
 * media served from the configured S3/R2 public base URLs. The result is a
 * candidate only; the server inspects it before treating it as playable.
 */
export function detectHostedSource(rawUrl: string, config: HostedBaseConfig = {}): HostedSourceMatch | null {
  const url = parseHttpsUrl(rawUrl);
  if (!url) return null;

  // Mux public playback: https://stream.mux.com/<playbackId>.m3u8 or /<playbackId>.mp4
  if (url.hostname === "stream.mux.com") {
    const match = /^\/([^/]+?)(?:\.(m3u8|mp4))?$/.exec(url.pathname);
    const playbackId = match?.[1];
    if (!playbackId || !MUX_PLAYBACK_ID.test(playbackId)) return null;
    const extension = match?.[2];
    const format: MediaFormat = extension === "mp4" ? "mp4" : "hls";
    return {
      provider: "mux",
      providerLabel: HOSTED_PROVIDER_LABEL.mux,
      format,
      playbackUrl:
        format === "mp4"
          ? `https://stream.mux.com/${playbackId}.mp4`
          : `https://stream.mux.com/${playbackId}.m3u8`,
      thumbnailUrl: `https://image.mux.com/${playbackId}/thumbnail.jpg`,
    };
  }

  // Cloudflare Stream: https://customer-<code>.cloudflarestream.com/<videoUid>[/manifest/video.m3u8]
  if (CLOUDFLARE_STREAM_HOST.test(url.hostname)) {
    const match = /^\/([A-Za-z0-9]{16,64})(?:\/(?:manifest\/video\.m3u8|iframe))?$/.exec(url.pathname);
    const videoUid = match?.[1];
    if (!videoUid || !CLOUDFLARE_STREAM_UID.test(videoUid)) return null;
    return {
      provider: "cloudflare_stream",
      providerLabel: HOSTED_PROVIDER_LABEL.cloudflare_stream,
      format: "hls",
      playbackUrl: `https://${url.hostname}/${videoUid}/manifest/video.m3u8`,
      thumbnailUrl: `https://${url.hostname}/${videoUid}/thumbnails/thumbnail.jpg`,
    };
  }

  const directFormat = formatFromExtension(url.pathname);
  if (!directFormat) return null;

  const bases: Array<{ provider: HostedProvider; url: string }> = [
    ...(config.r2PublicBaseUrls ?? []).map((base) => ({ provider: "r2" as const, url: base })),
    ...(config.s3PublicBaseUrls ?? []).map((base) => ({ provider: "s3" as const, url: base })),
  ];
  for (const base of bases) {
    if (!baseUrlMatches(url, base.url)) continue;
    return {
      provider: base.provider,
      providerLabel: HOSTED_PROVIDER_LABEL[base.provider],
      format: directFormat,
      playbackUrl: url.toString(),
      thumbnailUrl: null,
    };
  }

  return null;
}

export function parsePublicBaseUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim().replace(/\/+$/, ""))
    .filter((entry) => {
      try {
        return new URL(entry).protocol === "https:";
      } catch {
        return false;
      }
    });
}