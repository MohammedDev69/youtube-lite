import { z } from "zod";

export const mediaFormatSchema = z.enum(["mp4", "webm", "hls", "dash"]);

export const videoSourceTypeSchema = z.enum([
  "mp4",
  "webm",
  "hls",
  "dash",
  "authorized_hosted",
  "youtube",
]);

export const sourceProviderSchema = z.enum([
  "direct",
  "mux",
  "cloudflare_stream",
  "s3",
  "r2",
  "youtube",
  "upload",
  "unknown",
]);

export const videoKindSchema = z.enum(["UPLOAD", "RESOLVED"]);

export const videoStatusSchema = z.enum(["UPLOADED", "QUEUED", "PROCESSING", "READY", "FAILED", "UNPLAYABLE"]);

export const playbackUnavailableReasonSchema = z.enum([
  "YOUTUBE_REQUIRES_AUTHORIZED_SOURCE",
  "PROCESSING",
  "FAILED",
  "NOT_READY",
]);

export const renditionSchema = z.object({
  name: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bandwidth: z.number().int().positive(),
  videoCodec: z.string().min(1),
  audioCodec: z.string().nullable(),
});

export const subtitleTrackSchema = z.object({
  src: z.string().min(1),
  srcLang: z.string().min(1),
  label: z.string().min(1),
});

export const playbackCapabilitySchema = z.discriminatedUnion("playable", [
  z.object({
    playable: z.literal(true),
    protocol: z.enum(["progressive", "hls", "dash"]),
    format: mediaFormatSchema,
    url: z.string().min(1),
    mimeType: z.string().min(1),
    sizeBytes: z.number().int().nonnegative().nullable(),
    acceptsRanges: z.boolean().nullable(),
    dashUrl: z.string().min(1).nullable(),
  }),
  z.object({
    playable: z.literal(false),
    reason: playbackUnavailableReasonSchema,
    message: z.string().min(1),
  }),
]);

export const videoErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
});

export const videoSchema = z.object({
  id: z.string().min(1).max(64),
  kind: videoKindSchema,
  status: videoStatusSchema,
  title: z.string().nullable(),
  authorName: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  sourceType: videoSourceTypeSchema,
  provider: sourceProviderSchema,
  playback: playbackCapabilitySchema,
  posterUrl: z.string().nullable(),
  durationSeconds: z.number().nonnegative().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  videoCodec: z.string().nullable(),
  audioCodec: z.string().nullable(),
  progress: z.number().int().min(0).max(100),
  error: videoErrorSchema.nullable(),
  renditions: z.array(renditionSchema),
  subtitles: z.array(subtitleTrackSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type VideoDto = z.infer<typeof videoSchema>;
export type PlaybackCapability = z.infer<typeof playbackCapabilitySchema>;
export type Rendition = z.infer<typeof renditionSchema>;
export type SubtitleTrack = z.infer<typeof subtitleTrackSchema>;
export type VideoStatus = z.infer<typeof videoStatusSchema>;
export type VideoSourceType = z.infer<typeof videoSourceTypeSchema>;
export type SourceProvider = z.infer<typeof sourceProviderSchema>;

export const resolveRequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
});

export type ResolveRequest = z.infer<typeof resolveRequestSchema>;

export const resolveResponseSchema = z.object({
  video: videoSchema,
  source: z.object({
    inputUrl: z.string().min(1),
    canonicalUrl: z.string().min(1),
    kind: videoSourceTypeSchema,
    provider: sourceProviderSchema,
    providerLabel: z.string().nullable(),
  }),
  metadata: z.object({
    title: z.string().nullable(),
    authorName: z.string().nullable(),
    thumbnailUrl: z.string().nullable(),
    videoId: z.string().nullable(),
    format: mediaFormatSchema.nullable(),
    mimeType: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    acceptsRanges: z.boolean().nullable(),
  }),
});

export type ResolveResponse = z.infer<typeof resolveResponseSchema>;

export const videoStatusResponseSchema = z.object({
  id: z.string().min(1),
  status: videoStatusSchema,
  progress: z.number().int().min(0).max(100),
  error: videoErrorSchema.nullable(),
  playback: playbackCapabilitySchema,
  updatedAt: z.string(),
});

export type VideoStatusResponse = z.infer<typeof videoStatusResponseSchema>;

export const videoMetadataResponseSchema = z.object({
  id: z.string().min(1),
  title: z.string().nullable(),
  status: videoStatusSchema,
  sourceType: videoSourceTypeSchema,
  provider: sourceProviderSchema,
  durationSeconds: z.number().nonnegative().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  videoCodec: z.string().nullable(),
  audioCodec: z.string().nullable(),
  renditions: z.array(renditionSchema),
  subtitles: z.array(subtitleTrackSchema),
  hlsUrl: z.string().nullable(),
  dashUrl: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type VideoMetadataResponse = z.infer<typeof videoMetadataResponseSchema>;

export const videosListResponseSchema = z.object({
  items: z.array(videoSchema),
});

export type VideosListResponse = z.infer<typeof videosListResponseSchema>;

export const healthCheckSchema = z.object({
  ok: z.boolean(),
  detail: z.string().nullable(),
});

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string(),
  version: z.string(),
  uptimeSeconds: z.number(),
  checks: z.record(z.string(), healthCheckSchema),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const sourceIndicatorSchema = z.object({
  kind: videoSourceTypeSchema,
  label: z.string(),
  playable: z.boolean(),
  note: z.string(),
});

export const configResponseSchema = z.object({
  allowedHosts: z.array(z.string()),
  maxUploadBytes: z.number().int().positive(),
  maxSubtitleBytes: z.number().int().positive(),
  acceptedUploadTypes: z.array(z.string()),
  youtubeMetadataEnabled: z.boolean(),
  dashEnabled: z.boolean(),
  storageDriver: z.enum(["local", "s3", "r2"]),
  sourceIndicators: z.array(sourceIndicatorSchema),
  upload: z.object({
    enabled: z.boolean(),
    maxBytes: z.number().int().positive(),
    note: z.string(),
  }),
});

export type ConfigResponse = z.infer<typeof configResponseSchema>;

export const apiErrorResponseSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
  }),
});

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;