import type { Video as VideoRow } from "@prisma/client";
import { z } from "zod";
import {
  renditionSchema,
  sourceProviderSchema,
  subtitleTrackSchema,
  videoSourceTypeSchema,
  type PlaybackCapability,
  type Rendition,
  type ResolveResponse,
  type SubtitleTrack,
  type VideoDto,
  type VideoMetadataResponse,
  type VideoStatusResponse,
} from "../../../src/lib/contracts";
import { getErrorCopy, type MediaErrorCode } from "../../../src/lib/media-errors";
import { MIME_BY_FORMAT, type MediaFormat } from "../../../src/lib/media-format";
import type { ResolvedSource } from "../sources/source.types";

const renditionsSchema = z.array(renditionSchema);
const subtitlesSchema = z.array(subtitleTrackSchema);

function asRenditions(value: unknown): Rendition[] {
  const parsed = renditionsSchema.safeParse(value ?? []);
  return parsed.success ? parsed.data : [];
}

function asSubtitles(value: unknown): SubtitleTrack[] {
  const parsed = subtitlesSchema.safeParse(value ?? []);
  return parsed.success ? parsed.data : [];
}

export function metadataRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function sourceTypeOf(video: VideoRow): VideoDto["sourceType"] {
  const parsed = videoSourceTypeSchema.safeParse(video.sourceType);
  return parsed.success ? parsed.data : "mp4";
}

function providerOf(video: VideoRow): VideoDto["provider"] {
  const parsed = sourceProviderSchema.safeParse(video.provider);
  return parsed.success ? parsed.data : "unknown";
}

function formatOf(video: VideoRow): MediaFormat {
  if (video.sourceType === "hls" || video.sourceType === "dash" || video.sourceType === "webm") {
    return video.sourceType;
  }
  const fromMetadata = metadataRecord(video.metadata).format;
  const parsed = z.enum(["mp4", "webm", "hls", "dash"]).safeParse(fromMetadata);
  return parsed.success ? parsed.data : "mp4";
}

function streamUrl(videoId: string): string {
  return `/api/videos/${videoId}/stream`;
}

function dashUrl(videoId: string): string {
  return `/api/videos/${videoId}/stream/dash/manifest.mpd`;
}

function posterUrl(video: VideoRow): string | null {
  return video.kind === "UPLOAD" && video.posterKey ? `/api/videos/${video.id}/poster` : null;
}

function errorPayload(video: VideoRow): { code: string; message: string } | null {
  if (!video.errorCode) return null;
  return {
    code: video.errorCode,
    message: video.errorMessage || getErrorCopy(video.errorCode as MediaErrorCode).message,
  };
}

export function buildPlayback(video: VideoRow): PlaybackCapability {
  if (video.status === "FAILED") {
    return {
      playable: false,
      reason: "FAILED",
      message: video.errorMessage || getErrorCopy("PROCESSING_FAILED").message,
    };
  }
  if (video.status === "UNPLAYABLE" || video.sourceType === "youtube") {
    return {
      playable: false,
      reason: "YOUTUBE_REQUIRES_AUTHORIZED_SOURCE",
      message:
        "This YouTube link has public metadata only. Independent playback needs an authorized direct media source or a copy you are allowed to distribute.",
    };
  }
  if (video.status !== "READY") {
    return {
      playable: false,
      reason: "PROCESSING",
      message: "This video is still being prepared for streaming.",
    };
  }

  if (video.kind === "UPLOAD") {
    if (!video.hlsKey) {
      return { playable: false, reason: "NOT_READY", message: "The processed stream is not available." };
    }
    return {
      playable: true,
      protocol: "hls",
      format: "hls",
      url: streamUrl(video.id),
      mimeType: MIME_BY_FORMAT.hls,
      sizeBytes: video.sizeBytes === null ? null : Number(video.sizeBytes),
      acceptsRanges: null,
      dashUrl: video.dashKey ? dashUrl(video.id) : null,
    };
  }

  if (!video.playbackUrl) {
    return { playable: false, reason: "NOT_READY", message: "No authorized playback source is stored." };
  }
  const format = formatOf(video);
  return {
    playable: true,
    protocol: format === "hls" ? "hls" : format === "dash" ? "dash" : "progressive",
    format,
    url: video.playbackUrl,
    mimeType: video.mimeType || MIME_BY_FORMAT[format],
    sizeBytes: video.sizeBytes === null ? null : Number(video.sizeBytes),
    acceptsRanges: typeof metadataRecord(video.metadata).acceptsRanges === "boolean"
      ? Boolean(metadataRecord(video.metadata).acceptsRanges)
      : null,
    dashUrl: null,
  };
}

export function toVideoDto(video: VideoRow): VideoDto {
  const meta = metadataRecord(video.metadata);
  const authorName = typeof meta.authorName === "string" ? meta.authorName : null;
  const thumbnailUrl =
    typeof meta.thumbnailUrl === "string" && meta.thumbnailUrl.startsWith("https://") ? meta.thumbnailUrl : null;
  return {
    id: video.id,
    kind: video.kind,
    status: video.status,
    title: video.title,
    authorName,
    thumbnailUrl,
    sourceType: sourceTypeOf(video),
    provider: providerOf(video),
    playback: buildPlayback(video),
    posterUrl: posterUrl(video),
    durationSeconds: video.durationSeconds,
    width: video.width,
    height: video.height,
    sizeBytes: video.sizeBytes === null ? null : Number(video.sizeBytes),
    videoCodec: video.videoCodec,
    audioCodec: video.audioCodec,
    progress: video.progress,
    error: errorPayload(video),
    renditions: asRenditions(video.renditions),
    subtitles: asSubtitles(video.subtitles),
    createdAt: video.createdAt.toISOString(),
    updatedAt: video.updatedAt.toISOString(),
  };
}

export function toStatusResponse(video: VideoRow): VideoStatusResponse {
  return {
    id: video.id,
    status: video.status,
    progress: video.progress,
    error: errorPayload(video),
    playback: buildPlayback(video),
    updatedAt: video.updatedAt.toISOString(),
  };
}

export function toMetadataResponse(video: VideoRow): VideoMetadataResponse {
  const playback = buildPlayback(video);
  return {
    id: video.id,
    title: video.title,
    status: video.status,
    sourceType: sourceTypeOf(video),
    provider: providerOf(video),
    durationSeconds: video.durationSeconds,
    width: video.width,
    height: video.height,
    sizeBytes: video.sizeBytes === null ? null : Number(video.sizeBytes),
    videoCodec: video.videoCodec,
    audioCodec: video.audioCodec,
    renditions: asRenditions(video.renditions),
    subtitles: asSubtitles(video.subtitles),
    hlsUrl:
      playback.playable && playback.protocol === "hls"
        ? playback.url
        : video.kind === "UPLOAD" && video.hlsKey
          ? streamUrl(video.id)
          : null,
    dashUrl: playback.playable ? playback.dashUrl : video.kind === "UPLOAD" && video.dashKey ? dashUrl(video.id) : null,
    createdAt: video.createdAt.toISOString(),
    updatedAt: video.updatedAt.toISOString(),
  };
}

export function toResolveResponse(video: VideoRow, source: ResolvedSource): ResolveResponse {
  return {
    video: toVideoDto(video),
    source: {
      inputUrl: source.inputUrl,
      canonicalUrl: source.canonicalUrl,
      kind: source.kind,
      provider: source.provider,
      providerLabel: source.providerLabel,
    },
    metadata: {
      title: source.title,
      authorName: source.authorName,
      thumbnailUrl: source.thumbnailUrl,
      videoId: source.videoId,
      format: source.format,
      mimeType: source.mimeType,
      sizeBytes: source.sizeBytes,
      acceptsRanges: source.acceptsRanges,
    },
  };
}