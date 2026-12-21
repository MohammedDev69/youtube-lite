import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import type { Queue } from "bullmq";
import type { Prisma } from "@prisma/client";
import { AppError } from "../common/app-error";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import type { VideoDto } from "../../../src/lib/contracts";
import { contentTypeForFile } from "../storage/storage.types";
import { PROCESSING_JOB, PROCESSING_QUEUE, type ProcessingJobData } from "../processing/queue";
import { toVideoDto } from "./video.mapper";
import {
  sanitizeTitle,
  sniffContainer,
  uploadFieldsSchema,
  validateDeclaredUpload,
  validateSubtitleFile,
} from "./upload.validation";

export interface UploadFiles {
  file?: Express.Multer.File[];
  subtitle?: Express.Multer.File[];
}

async function removeTempFiles(files: UploadFiles): Promise<void> {
  for (const file of [...(files.file ?? []), ...(files.subtitle ?? [])]) {
    await unlink(file.path).catch(() => undefined);
  }
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger("UploadsService");

  constructor(
    @Inject(ENV) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(PROCESSING_QUEUE) private readonly queue: Queue<ProcessingJobData>,
  ) {}

  async create(files: UploadFiles, body: unknown): Promise<VideoDto> {
    const parsedFields = uploadFieldsSchema.safeParse(body ?? {});
    if (!parsedFields.success) {
      await removeTempFiles(files);
      throw new AppError("INVALID_REQUEST", "Check the upload fields and try again.");
    }
    const fields = parsedFields.data;

    try {
      const upload = files.file?.[0];
      if (!upload) throw new AppError("INVALID_REQUEST", "Choose a video file to upload.");
      if (upload.size <= 0) throw new AppError("UNSUPPORTED_MEDIA_TYPE", "The uploaded file is empty.");
      if (upload.size > this.config.MAX_UPLOAD_BYTES) throw new AppError("UPLOAD_TOO_LARGE");

      let declaredContainer: "mp4" | "webm";
      try {
        declaredContainer = validateDeclaredUpload(upload.originalname, upload.mimetype);
      } catch {
        throw new AppError("UNSUPPORTED_MEDIA_TYPE");
      }
      const sniffed = await sniffContainer(upload.path);
      if (!sniffed) throw new AppError("UNSUPPORTED_MEDIA_TYPE", "The file is not a recognizable MP4 or WebM/Matroska container.");

      const subtitleFile = files.subtitle?.[0];
      const subtitle = subtitleFile
        ? await validateSubtitleFile(subtitleFile, this.config.MAX_SUBTITLE_BYTES, fields).catch(() => {
            throw new AppError("SUBTITLE_INVALID");
          })
        : null;

      const id = randomUUID();
      const storagePrefix = `videos/${id}`;
      const sourceKey = `${storagePrefix}/source/input${upload.originalname.toLowerCase().match(/\.(mp4|m4v|mov|webm|mkv)$/)?.[0] ?? (declaredContainer === "mp4" ? ".mp4" : ".webm")}`;
      const subtitleKey = subtitle ? `${storagePrefix}/subtitles/${subtitle.language}.vtt` : null;
      const subtitles = subtitle
        ? ([
            {
              src: `/api/videos/${id}/subtitles`,
              srcLang: subtitle.language,
              label: subtitle.label.slice(0, 40),
            },
          ] satisfies Prisma.InputJsonValue)
        : undefined;

      try {
        await this.storage.putFile(sourceKey, upload.path, contentTypeForFile(upload.originalname));
        if (subtitle && subtitleKey) {
          await this.storage.putBuffer(subtitleKey, subtitle.buffer, "text/vtt; charset=utf-8");
        }
      } catch (error) {
        this.logger.error(`Storing upload ${id} failed: ${error instanceof Error ? error.message : "unknown"}`);
        await this.storage.deletePrefix(storagePrefix).catch(() => undefined);
        throw new AppError("STORAGE_FAILURE");
      }

      let row;
      try {
        row = await this.prisma.video.create({
          data: {
            id,
            kind: "UPLOAD",
            status: "QUEUED",
            title: sanitizeTitle(fields.title, upload.originalname),
            sourceType: sniffed,
            provider: "upload",
            mimeType: contentTypeForFile(upload.originalname),
            sizeBytes: BigInt(upload.size),
            progress: 0,
            storagePrefix,
            sourceObjectKey: sourceKey,
            ...(subtitles ? { subtitles } : {}),
          },
        });
      } catch (error) {
        this.logger.error(`Creating upload row ${id} failed: ${error instanceof Error ? error.message : "unknown"}`);
        await this.storage.deletePrefix(storagePrefix).catch(() => undefined);
        throw new AppError("INTERNAL_ERROR");
      }

      try {
        await this.queue.add(
          PROCESSING_JOB,
          { videoId: id },
          { jobId: id, attempts: 1, removeOnComplete: 100, removeOnFail: 100 },
        );
      } catch (error) {
        this.logger.error(`Queueing upload ${id} failed: ${error instanceof Error ? error.message : "unknown"}`);
        await this.prisma.video.delete({ where: { id } }).catch(() => undefined);
        await this.storage.deletePrefix(storagePrefix).catch(() => undefined);
        throw new AppError(
          "PROCESSING_FAILED",
          "The upload was received, but the processing queue is unavailable. Try again in a moment.",
          503,
        );
      }

      return toVideoDto(row);
    } finally {
      await removeTempFiles(files);
    }
  }
}