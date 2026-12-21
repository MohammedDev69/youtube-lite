import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { AppError } from "../common/app-error";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import type { Rendition } from "../../../src/lib/contracts";
import { FfmpegService } from "./ffmpeg.service";
import { FfprobeService } from "./ffprobe.service";
import { selectRenditions } from "./presets";

type ProgressCallback = (progress: number) => void | Promise<void>;

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger("VideoProcessingService");

  constructor(
    @Inject(ENV) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly ffprobe: FfprobeService,
    private readonly ffmpeg: FfmpegService,
  ) {}

  async process(videoId: string, onProgress?: ProgressCallback): Promise<void> {
    const row = await this.prisma.video.findUnique({ where: { id: videoId } });
    if (!row || row.kind !== "UPLOAD" || !row.sourceObjectKey || !row.storagePrefix) {
      throw new Error(`Upload ${videoId} is missing its source object`);
    }

    const prefix = row.storagePrefix;
    let lastSaved = 0;
    let lastProgress = 0;
    const persistProgress = async (progress: number) => {
      const clamped = Math.max(0, Math.min(99, Math.round(progress)));
      lastProgress = clamped;
      if (clamped < lastSaved + 4 && Date.now() - lastSaved < 2_000) return;
      lastSaved = Date.now();
      await this.prisma.video.update({ where: { id: videoId }, data: { status: "PROCESSING", progress: clamped } });
      await onProgress?.(clamped);
    };

    await this.prisma.video.update({
      where: { id: videoId },
      data: { status: "PROCESSING", progress: 1, errorCode: null, errorMessage: null },
    });
    await onProgress?.(1);

    const workDir = await mkdtemp(path.join(this.config.workDir, "video-"));
    const sourceExtension = path.extname(row.sourceObjectKey) || ".mp4";
    const sourcePath = path.join(workDir, `input${sourceExtension}`);

    try {
      try {
        await this.storage.downloadToFile(row.sourceObjectKey, sourcePath);
      } catch (error) {
        this.logger.error(`Downloading source for ${videoId} failed: ${error instanceof Error ? error.message : "unknown"}`);
        throw new AppError("STORAGE_FAILURE");
      }
      await persistProgress(4);

      let probe;
      try {
        probe = await this.ffprobe.probe(sourcePath);
      } catch (error) {
        this.logger.error(`ffprobe failed for ${videoId}: ${error instanceof Error ? error.message : "unknown"}`);
        throw new AppError("PROCESSING_FAILED", "The source file could not be inspected as video.");
      }

      if (!probe.video) {
        throw new AppError("UNSUPPORTED_MEDIA_TYPE", "The uploaded file has no video stream.");
      }
      if (!Number.isFinite(probe.durationSeconds) || probe.durationSeconds <= 0) {
        throw new AppError("PROCESSING_FAILED", "The source duration could not be determined.");
      }
      if (probe.durationSeconds > this.config.MAX_DURATION_SECONDS) throw new AppError("DURATION_TOO_LONG");

      const renditions = selectRenditions(probe.video.width, probe.video.height);
      const hasAudio = Boolean(probe.audio);
      await persistProgress(8);

      const hlsRoot = path.join(workDir, "hls");
      const encodedRenditions: Rendition[] = [];
      const total = renditions.length;

      for (let index = 0; index < renditions.length; index += 1) {
        const rendition = renditions[index];
        const from = 10 + (index / total) * 72;
        const span = 72 / total;
        await this.ffmpeg.generateHlsRendition(sourcePath, path.join(hlsRoot, rendition.name), rendition, {
          durationSeconds: probe.durationSeconds,
          fps: probe.video.fps,
          hasAudio,
          onProgress: (ratio) => {
            void persistProgress(from + ratio * span);
          },
        });
        encodedRenditions.push({
          name: rendition.name,
          width: rendition.width,
          height: rendition.height,
          bandwidth: rendition.bandwidth,
          videoCodec: "h264",
          audioCodec: hasAudio ? "aac" : null,
        });
        await persistProgress(from + span);
      }

      await this.ffmpeg.writeMasterPlaylist(hlsRoot, renditions);
      await persistProgress(84);

      let dashManifest: string | null = null;
      if (this.config.ENABLE_DASH) {
        const highest = renditions[renditions.length - 1];
        dashManifest = await this.ffmpeg.generateDash(sourcePath, path.join(workDir, "dash"), highest, {
          durationSeconds: probe.durationSeconds,
          fps: probe.video.fps,
          hasAudio,
          onProgress: (ratio) => {
            void persistProgress(84 + ratio * 8);
          },
        });
        await persistProgress(92);
      }

      const posterPath = path.join(workDir, "poster.jpg");
      try {
        await this.ffmpeg.generatePoster(sourcePath, posterPath, probe.durationSeconds);
      } catch (error) {
        this.logger.warn(`Poster generation failed for ${videoId}: ${error instanceof Error ? error.message : "unknown"}`);
      }
      await persistProgress(94);

      try {
        await this.storage.putDirectory(hlsRoot, `${prefix}/hls`);
        if (dashManifest) {
          await this.storage.putDirectory(path.join(workDir, "dash"), `${prefix}/dash`);
        }
        await this.storage.putFile(`${prefix}/poster.jpg`, posterPath, "image/jpeg");
      } catch (error) {
        this.logger.error(`Uploading processed files for ${videoId} failed: ${error instanceof Error ? error.message : "unknown"}`);
        throw new AppError("STORAGE_FAILURE");
      }
      await persistProgress(99);

      const highest = renditions[renditions.length - 1];
      await this.prisma.video.update({
        where: { id: videoId },
        data: {
          status: "READY",
          progress: 100,
          errorCode: null,
          errorMessage: null,
          durationSeconds: probe.durationSeconds,
          width: highest.width,
          height: highest.height,
          videoCodec: "h264",
          audioCodec: hasAudio ? "aac" : null,
          hlsKey: `${prefix}/hls/master.m3u8`,
          dashKey: dashManifest ? `${prefix}/dash/manifest.mpd` : null,
          posterKey: `${prefix}/poster.jpg`,
          renditions: encodedRenditions as unknown as Prisma.InputJsonValue,
        },
      });
      await onProgress?.(100);

      if (!this.config.KEEP_SOURCE) {
        await this.storage.delete(row.sourceObjectKey).catch(() => undefined);
      }
    } catch (error) {
      const code = error instanceof AppError ? error.code : "PROCESSING_FAILED";
      const message = error instanceof AppError ? error.message : "The video could not be processed.";
      this.logger.error(
        `Processing upload ${videoId} failed at ${lastProgress}%: ${error instanceof Error ? error.message : "unknown"}`,
      );

      await this.storage.deletePrefix(`${prefix}/hls`).catch(() => undefined);
      await this.storage.deletePrefix(`${prefix}/dash`).catch(() => undefined);
      await this.storage.delete(`${prefix}/poster.jpg`).catch(() => undefined);
      if (!this.config.KEEP_SOURCE) {
        await this.storage.delete(row.sourceObjectKey).catch(() => undefined);
      }

      await this.prisma.video
        .update({
          where: { id: videoId },
          data: {
            status: "FAILED",
            errorCode: code,
            errorMessage: message,
            progress: Math.min(99, lastProgress),
          },
        })
        .catch(() => undefined);
      throw error;
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}