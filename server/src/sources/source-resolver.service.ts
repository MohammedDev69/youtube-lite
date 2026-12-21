import { Inject, Injectable } from "@nestjs/common";
import { AppError, httpStatusForCode } from "../common/app-error";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { YoutubeMetadataService } from "../youtube/youtube-metadata.service";
import { detectHostedSource, type HostedSourceMatch } from "../../../src/lib/hosted-sources";
import type { MediaFormat } from "../../../src/lib/media-format";
import { isYouTubeHost, parseYouTubeUrl } from "../../../src/lib/youtube";
import { MediaInspector } from "./media-inspector";
import { YOUTUBE_PLAYBACK_MESSAGE, type ResolvedSource } from "./source.types";

function titleFromUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const last = url.pathname.split("/").filter(Boolean).pop() ?? "";
    let decoded = last;
    try {
      decoded = decodeURIComponent(last);
    } catch {
      decoded = last;
    }
    const base = decoded
      .replace(/\.[A-Za-z0-9]{1,5}$/, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return base === "" ? null : base.slice(0, 120);
  } catch {
    return null;
  }
}

function protocolForFormat(format: MediaFormat): "progressive" | "hls" | "dash" {
  if (format === "hls") return "hls";
  if (format === "dash") return "dash";
  return "progressive";
}

@Injectable()
export class SourceResolverService {
  constructor(
    @Inject(ENV) private readonly config: AppConfig,
    private readonly youtube: YoutubeMetadataService,
    private readonly inspector: MediaInspector,
  ) {}

  /**
   * Classifies a user-submitted URL and returns only capabilities that were
   * verified. YouTube links return public metadata with no playable source;
   * direct/hosted links are inspected with SSRF and allowlist rules. No stream
   * URL is ever invented.
   */
  async resolve(inputUrl: string): Promise<ResolvedSource> {
    const input = inputUrl.trim();

    const youtube = parseYouTubeUrl(input);
    if (youtube.ok) {
      const metadata = await this.youtube.fetch(youtube.target.videoId);
      return {
        inputUrl: input,
        canonicalUrl: youtube.canonicalUrl,
        kind: "youtube",
        provider: "youtube",
        providerLabel: "YouTube",
        format: null,
        mimeType: null,
        sizeBytes: null,
        acceptsRanges: null,
        playback: {
          playable: false,
          reason: "YOUTUBE_REQUIRES_AUTHORIZED_SOURCE",
          message: YOUTUBE_PLAYBACK_MESSAGE,
        },
        playbackUrl: null,
        title: metadata?.title ?? null,
        authorName: metadata?.authorName ?? null,
        thumbnailUrl: metadata?.thumbnailUrl ?? null,
        videoId: youtube.target.videoId,
      };
    }
    if (youtube.reason === "invalid-youtube" || isYouTubeHost(input)) {
      throw new AppError("YOUTUBE_LINK_UNSUPPORTED");
    }

    const hosted = detectHostedSource(input, {
      s3PublicBaseUrls: this.config.s3PublicBaseUrls,
      r2PublicBaseUrls: this.config.r2PublicBaseUrls,
    });
    if (hosted) return this.resolveHosted(input, hosted);

    const inspected = await this.inspector.inspect(input, this.config.allowedHosts);
    if (!inspected.ok) throw new AppError(inspected.code, undefined, httpStatusForCode(inspected.code));

    const { metadata } = inspected;
    return {
      inputUrl: input,
      canonicalUrl: metadata.requestedUrl,
      kind: metadata.format,
      provider: "direct",
      providerLabel: null,
      format: metadata.format,
      mimeType: metadata.mimeType,
      sizeBytes: metadata.sizeBytes,
      acceptsRanges: metadata.acceptsRanges,
      playback: {
        playable: true,
        protocol: protocolForFormat(metadata.format),
        format: metadata.format,
        url: metadata.url,
        mimeType: metadata.mimeType,
        sizeBytes: metadata.sizeBytes,
        acceptsRanges: metadata.acceptsRanges,
        dashUrl: null,
      },
      playbackUrl: metadata.url,
      title: titleFromUrl(metadata.url),
      authorName: null,
      thumbnailUrl: null,
      videoId: null,
    };
  }

  private async resolveHosted(input: string, hosted: HostedSourceMatch): Promise<ResolvedSource> {
    const inspected = await this.inspector.inspect(hosted.playbackUrl, this.config.allowedHosts);
    if (!inspected.ok) throw new AppError(inspected.code, undefined, httpStatusForCode(inspected.code));

    const { metadata } = inspected;
    const format = metadata.format;
    return {
      inputUrl: input,
      canonicalUrl: metadata.requestedUrl,
      kind: "authorized_hosted",
      provider: hosted.provider,
      providerLabel: hosted.providerLabel,
      format,
      mimeType: metadata.mimeType,
      sizeBytes: metadata.sizeBytes,
      acceptsRanges: metadata.acceptsRanges,
      playback: {
        playable: true,
        protocol: protocolForFormat(format),
        format,
        url: metadata.url,
        mimeType: metadata.mimeType,
        sizeBytes: metadata.sizeBytes,
        acceptsRanges: metadata.acceptsRanges,
        dashUrl: null,
      },
      playbackUrl: metadata.url,
      title: null,
      authorName: null,
      thumbnailUrl: hosted.thumbnailUrl,
      videoId: null,
    };
  }
}