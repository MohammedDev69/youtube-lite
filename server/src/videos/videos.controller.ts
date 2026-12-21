import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileFieldsInterceptor } from "@nestjs/platform-express";
import { ApiBody, ApiConsumes, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { z } from "zod";
import { AppError } from "../common/app-error";
import { RateLimit, RateLimitGuard } from "../common/rate-limit.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { resolveRequestSchema, subtitleTrackSchema, type VideoDto } from "../../../src/lib/contracts";
import { validateMediaUrl } from "../../../src/lib/url-validation";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { contentTypeForFile } from "../storage/storage.types";
import { isSafeRendition, isSafeSegmentName, rewriteMasterPlaylist, rewriteMediaPlaylist } from "./playlist";
import { UploadsService, type UploadFiles } from "./uploads.service";
import { VideosService } from "./videos.service";

const subtitleTracksSchema = z.array(subtitleTrackSchema);
const SIGNED_URL_TTL_SECONDS = 600;

function renditionNames(value: unknown): string[] {
  const parsed = z
    .array(z.object({ name: z.string() }))
    .safeParse(value ?? []);
  return parsed.success ? parsed.data.map((entry) => entry.name) : [];
}

@ApiTags("videos")
@Controller("videos")
export class VideosController {
  constructor(
    @Inject(ENV) private readonly config: AppConfig,
    private readonly videos: VideosService,
    private readonly uploads: UploadsService,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Post("resolve")
  @UseGuards(RateLimitGuard)
  @RateLimit("resolve")
  @HttpCode(200)
  @ApiOperation({
    summary: "Classify a video URL and return verified playback capability",
    description:
      "YouTube links return official metadata with no playable source. Direct MP4/WebM/HLS/DASH and recognized hosted sources are inspected, then described without inventing stream URLs.",
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["url"],
      properties: { url: { type: "string", example: "https://example.com/video.mp4" } },
    },
  })
  @ApiResponse({ status: 200, description: "Resolved source, video record, and metadata" })
  @ApiResponse({ status: 400, description: "Invalid or unsupported URL" })
  @ApiResponse({ status: 403, description: "Host not allowlisted" })
  @ApiResponse({ status: 429, description: "Rate limited" })
  async resolve(@Body(new ZodValidationPipe(resolveRequestSchema)) body: { url: string }) {
    return this.videos.resolve(body.url);
  }

  @Post("upload")
  @UseGuards(RateLimitGuard)
  @RateLimit("upload")
  @HttpCode(202)
  @UseInterceptors(FileFieldsInterceptor([{ name: "file", maxCount: 1 }, { name: "subtitle", maxCount: 1 }]))
  @ApiOperation({
    summary: "Upload an authorized video for HLS processing",
    description:
      "Accepts MP4, MOV, M4V, WebM, or MKV up to the configured size limit. The file is stored, queued with BullMQ, and processed with FFmpeg into adaptive HLS renditions.",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", format: "binary" },
        subtitle: { type: "string", format: "binary", description: "Optional WebVTT subtitle file" },
        title: { type: "string" },
        subtitleLanguage: { type: "string", example: "en" },
        subtitleLabel: { type: "string", example: "English" },
      },
    },
  })
  @ApiResponse({ status: 202, description: "Upload accepted and queued for processing" })
  @ApiResponse({ status: 413, description: "Upload too large" })
  @ApiResponse({ status: 415, description: "Unsupported media type" })
  async upload(@UploadedFiles() files: UploadFiles, @Body() body: unknown): Promise<VideoDto> {
    return this.uploads.create(files, body);
  }

  @Get()
  @ApiOperation({ summary: "List recent uploaded videos (public library)" })
  async list(@Query("limit") limit?: string): Promise<{ items: VideoDto[] }> {
    return { items: await this.videos.list(Number(limit ?? 12)) };
  }

  @Get(":id/status")
  @ApiParam({ name: "id", description: "Video UUID" })
  @ApiOperation({ summary: "Processing status and progress" })
  async status(@Param("id") id: string) {
    return this.videos.status(id);
  }

  @Get(":id/metadata")
  @ApiParam({ name: "id", description: "Video UUID" })
  @ApiOperation({ summary: "Technical metadata (no internal paths)" })
  async metadata(@Param("id") id: string) {
    return this.videos.metadata(id);
  }

  @Get(":id/stream")
  @ApiParam({ name: "id", description: "Video UUID" })
  @ApiOperation({
    summary: "Stream entry point",
    description:
      "Uploaded videos serve a rewritten HLS master playlist (or redirect to the configured CDN). Resolved direct sources redirect to their verified URL. YouTube links return a clear 409.",
  })
  async stream(@Param("id") id: string, @Res() res: Response): Promise<void> {
    const row = await this.videos.findRow(id);

    if (row.kind === "RESOLVED") {
      if (row.status !== "READY" || !row.playbackUrl) {
        throw new AppError("PLAYBACK_NOT_AVAILABLE", row.errorMessage ?? undefined, 409);
      }
      const check = validateMediaUrl(row.playbackUrl, this.config.allowedHosts);
      if (!check.ok) throw new AppError("HOST_NOT_ALLOWED", "The stored source is no longer on the media allowlist.");
      res.redirect(302, row.playbackUrl);
      return;
    }

    if (row.status !== "READY" || !row.hlsKey || !row.storagePrefix) {
      throw new AppError(
        "PLAYBACK_NOT_AVAILABLE",
        row.status === "FAILED"
          ? row.errorMessage ?? "Processing failed for this upload."
          : "This video is still being prepared for streaming.",
        409,
      );
    }

    const publicUrl = this.storage.publicUrl(row.hlsKey);
    if (publicUrl) {
      res.redirect(302, publicUrl);
      return;
    }

    const content = (await this.storage.getBuffer(row.hlsKey).catch(() => null))?.toString("utf8");
    if (!content) throw new AppError("STORAGE_FAILURE", "The processed playlist could not be read.");
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Cache-Control", "no-store");
    res.send(rewriteMasterPlaylist(content, row.id));
  }

  @Get(":id/stream/hls/:rendition/index.m3u8")
  @ApiOperation({ summary: "HLS media playlist with rewritten segment URLs" })
  async hlsPlaylist(
    @Param("id") id: string,
    @Param("rendition") rendition: string,
    @Res() res: Response,
  ): Promise<void> {
    if (!isSafeRendition(rendition)) throw new AppError("MEDIA_NOT_FOUND");
    const row = await this.videos.findRow(id);
    if (row.kind !== "UPLOAD" || row.status !== "READY" || !row.storagePrefix) throw new AppError("MEDIA_NOT_FOUND");
    if (!renditionNames(row.renditions).includes(rendition)) throw new AppError("MEDIA_NOT_FOUND");

    const key = `${row.storagePrefix}/hls/${rendition}/index.m3u8`;
    const publicUrl = this.storage.publicUrl(key);
    if (publicUrl) {
      res.redirect(302, publicUrl);
      return;
    }
    const content = (await this.storage.getBuffer(key).catch(() => null))?.toString("utf8");
    if (!content) throw new AppError("MEDIA_NOT_FOUND");
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Cache-Control", "no-store");
    res.send(rewriteMediaPlaylist(content, row.id, rendition));
  }

  @Get(":id/stream/hls/:rendition/:segment")
  @ApiOperation({ summary: "HLS segment (local range response or signed storage redirect)" })
  async hlsSegment(
    @Param("id") id: string,
    @Param("rendition") rendition: string,
    @Param("segment") segment: string,
    @Res() res: Response,
  ): Promise<void> {
    if (!isSafeRendition(rendition) || !isSafeSegmentName(segment) || !/\.(ts|m4s)$/i.test(segment)) {
      throw new AppError("MEDIA_NOT_FOUND");
    }
    const row = await this.videos.findRow(id);
    if (row.kind !== "UPLOAD" || row.status !== "READY" || !row.storagePrefix) throw new AppError("MEDIA_NOT_FOUND");
    if (!renditionNames(row.renditions).includes(rendition)) throw new AppError("MEDIA_NOT_FOUND");

    await this.sendStoredFile(res, `${row.storagePrefix}/hls/${rendition}/${segment}`, "private, max-age=3600");
  }

  @Get(":id/stream/dash/:file")
  @ApiOperation({ summary: "Optional DASH manifest or segment" })
  async dashFile(@Param("id") id: string, @Param("file") file: string, @Res() res: Response): Promise<void> {
    if (!isSafeSegmentName(file) || !/\.(mpd|m4s)$/i.test(file)) throw new AppError("MEDIA_NOT_FOUND");
    const row = await this.videos.findRow(id);
    if (row.kind !== "UPLOAD" || row.status !== "READY" || !row.storagePrefix || !row.dashKey) {
      throw new AppError("MEDIA_NOT_FOUND");
    }
    const key = `${row.storagePrefix}/dash/${file}`;
    if (file.endsWith(".mpd")) {
      if (!(await this.storage.exists(key))) throw new AppError("MEDIA_NOT_FOUND");
      const content = (await this.storage.getBuffer(key).catch(() => null))?.toString("utf8");
      if (!content) throw new AppError("STORAGE_FAILURE");
      res.setHeader("Content-Type", "application/dash+xml");
      res.setHeader("Cache-Control", "no-store");
      res.send(content);
      return;
    }
    await this.sendStoredFile(res, key, "private, max-age=3600");
  }

  @Get(":id/subtitles")
  @ApiOperation({ summary: "WebVTT subtitle track for an uploaded video" })
  async subtitles(@Param("id") id: string, @Res() res: Response): Promise<void> {
    const row = await this.videos.findRow(id);
    const tracks = subtitleTracksSchema.safeParse(row.subtitles ?? []);
    const track = tracks.success ? tracks.data[0] : undefined;
    if (!track || !row.storagePrefix) throw new AppError("MEDIA_NOT_FOUND");
    const safeLanguage = track.srcLang.replace(/[^A-Za-z0-9-]/g, "");
    if (safeLanguage === "") throw new AppError("MEDIA_NOT_FOUND");
    const content = await this.storage
      .getBuffer(`${row.storagePrefix}/subtitles/${safeLanguage}.vtt`)
      .catch(() => null);
    if (!content) throw new AppError("MEDIA_NOT_FOUND");
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.send(content);
  }

  @Get(":id/poster")
  @ApiOperation({ summary: "Poster frame for an uploaded video" })
  async poster(@Param("id") id: string, @Res() res: Response): Promise<void> {
    const row = await this.videos.findRow(id);
    if (!row.posterKey) throw new AppError("MEDIA_NOT_FOUND");
    await this.sendStoredFile(res, row.posterKey, "private, max-age=86400");
  }

  @Get(":id")
  @ApiParam({ name: "id", description: "Video UUID" })
  @ApiOperation({ summary: "Video record with playback capability" })
  async findOne(@Param("id") id: string): Promise<VideoDto> {
    return this.videos.findOne(id);
  }

  private async sendStoredFile(res: Response, key: string, cacheControl: string): Promise<void> {
    const publicUrl = this.storage.publicUrl(key);
    if (publicUrl) {
      res.redirect(302, publicUrl);
      return;
    }

    const exists = await this.storage.exists(key).catch(() => false);
    if (!exists) throw new AppError("MEDIA_NOT_FOUND");

    const localPath = this.storage.getLocalPath(key);
    if (localPath) {
      res.sendFile(localPath, {
        acceptRanges: true,
        cacheControl: false,
        headers: { "Content-Type": contentTypeForFile(key), "Cache-Control": cacheControl },
      });
      return;
    }

    const signedUrl = await this.storage.getSignedUrl(key, SIGNED_URL_TTL_SECONDS);
    if (!signedUrl) throw new AppError("STORAGE_FAILURE");
    res.setHeader("Cache-Control", cacheControl);
    res.redirect(302, signedUrl);
  }
}