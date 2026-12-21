import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { MulterModule } from "@nestjs/platform-express";
import { diskStorage } from "multer";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { RateLimitGuard } from "../common/rate-limit.guard";
import { PROCESSING_QUEUE } from "../processing/queue";
import { SourcesModule } from "../sources/sources.module";
import { UploadsService } from "./uploads.service";
import { VideosController } from "./videos.controller";
import { VideosService } from "./videos.service";

@Module({
  imports: [
    SourcesModule,
    BullModule.registerQueue({ name: PROCESSING_QUEUE }),
    MulterModule.registerAsync({
      inject: [ENV],
      useFactory: (config: AppConfig) => ({
        storage: diskStorage({
          destination: (
            _request: Express.Request,
            _file: Express.Multer.File,
            callback: (error: Error | null, destination: string) => void,
          ) => {
            mkdir(config.uploadTempDir, { recursive: true })
              .then(() => callback(null, config.uploadTempDir))
              .catch((error: Error) => callback(error, config.uploadTempDir));
          },
          filename: (
            _request: Express.Request,
            file: Express.Multer.File,
            callback: (error: Error | null, filename: string) => void,
          ) => {
            const extension = path
              .extname(file.originalname)
              .toLowerCase()
              .replace(/[^.a-z0-9]/g, "")
              .slice(0, 10);
            callback(null, `${randomUUID()}${extension}`);
          },
        }),
        limits: {
          fileSize: config.MAX_UPLOAD_BYTES,
          files: 2,
          fields: 5,
          parts: 8,
        },
      }),
    }),
  ],
  controllers: [VideosController],
  providers: [VideosService, UploadsService, RateLimitGuard],
  exports: [VideosService],
})
export class VideosModule {}