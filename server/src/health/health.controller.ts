import { Controller, Get, Inject, Res } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { FfmpegService } from "../processing/ffmpeg.service";
import { FfprobeService } from "../processing/ffprobe.service";
import { PrismaService } from "../prisma/prisma.service";
import { CacheService } from "../redis/cache.service";
import { StorageService } from "../storage/storage.service";
import type { HealthResponse } from "../../../src/lib/contracts";

const STARTED_AT = Date.now();

async function within<T>(promise: Promise<T>, milliseconds: number, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), milliseconds)),
  ]);
}

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(
    @Inject(ENV) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly storage: StorageService,
    private readonly ffmpeg: FfmpegService,
    private readonly ffprobe: FfprobeService,
  ) {}

  @Get()
  @ApiOperation({ summary: "Liveness and dependency status" })
  @ApiResponse({ status: 200, description: "All dependencies healthy" })
  @ApiResponse({ status: 503, description: "One or more dependencies degraded" })
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const [database, redis, storage, ffmpeg, ffprobe] = await Promise.all([
      within(this.prisma.ping().then(() => true), 2_000, false),
      within(this.cache.ping(), 2_000, false),
      within(this.storage.check(), 2_500, { ok: false, detail: "storage check timed out" }),
      within(this.ffmpeg.isAvailable(), 1_500, false),
      within(this.ffprobe.isAvailable(), 1_500, false),
    ]);

    const checks = {
      database: { ok: database, detail: database ? null : "unreachable" },
      redis: { ok: redis, detail: redis ? null : "unreachable (queue processing unavailable)" },
      storage: { ok: storage.ok, detail: storage.detail },
      ffmpeg: { ok: ffmpeg, detail: ffmpeg ? null : "binary not found" },
      ffprobe: { ok: ffprobe, detail: ffprobe ? null : "binary not found" },
    };
    const status = Object.values(checks).every((entry) => entry.ok) ? "ok" : "degraded";
    if (status === "degraded") res.status(503);

    return {
      status,
      service: "youtube-lite-api",
      version: "1.0.0",
      uptimeSeconds: Math.round((Date.now() - STARTED_AT) / 1_000),
      checks,
    };
  }
}