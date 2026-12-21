import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CacheService } from "../redis/cache.service";
import { SourceResolverService } from "../sources/source-resolver.service";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { AppError } from "../common/app-error";
import type { ResolveResponse, VideoMetadataResponse, VideoStatusResponse } from "../../../src/lib/contracts";
import { toMetadataResponse, toResolveResponse, toStatusResponse, toVideoDto } from "./video.mapper";
import type { VideoDto } from "../../../src/lib/contracts";

const VIDEO_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LIST_LIMIT = 50;

export function assertVideoId(id: string): string {
  if (!VIDEO_ID_PATTERN.test(id)) throw new AppError("VIDEO_NOT_FOUND");
  return id;
}

@Injectable()
export class VideosService {
  constructor(
    @Inject(ENV) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly resolver: SourceResolverService,
  ) {}

  async resolve(inputUrl: string): Promise<ResolveResponse> {
    const cacheKey = `youtube-lite:resolve:${createHash("sha256").update(inputUrl.trim()).digest("hex")}`;
    const cached = await this.cache.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as ResolveResponse;
      } catch {
        // A corrupt cache entry is ignored and resolved again.
      }
    }

    const source = await this.resolver.resolve(inputUrl);
    const row = await this.prisma.video.create({
      data: {
        id: randomUUID(),
        kind: "RESOLVED",
        status: source.kind === "youtube" ? "UNPLAYABLE" : "READY",
        title: source.title,
        sourceType: source.kind,
        provider: source.provider,
        originalUrl: source.canonicalUrl,
        playbackUrl: source.playbackUrl,
        mimeType: source.mimeType,
        sizeBytes: source.sizeBytes === null ? null : BigInt(source.sizeBytes),
        progress: 100,
        metadata: {
          authorName: source.authorName,
          thumbnailUrl: source.thumbnailUrl,
          videoId: source.videoId,
          providerLabel: source.providerLabel,
          format: source.format,
          acceptsRanges: source.acceptsRanges,
        },
      },
    });

    const response = toResolveResponse(row, source);
    if (this.config.RESOLVE_CACHE_TTL_SECONDS > 0) {
      await this.cache.setex(cacheKey, this.config.RESOLVE_CACHE_TTL_SECONDS, JSON.stringify(response));
    }
    return response;
  }

  async findOne(id: string): Promise<VideoDto> {
    const row = await this.findRow(id);
    return toVideoDto(row);
  }

  async status(id: string): Promise<VideoStatusResponse> {
    const row = await this.findRow(id);
    return toStatusResponse(row);
  }

  async metadata(id: string): Promise<VideoMetadataResponse> {
    const row = await this.findRow(id);
    return toMetadataResponse(row);
  }

  async list(limit: number): Promise<VideoDto[]> {
    const take = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), MAX_LIST_LIMIT) : 12;
    const rows = await this.prisma.video.findMany({
      where: { kind: "UPLOAD" },
      orderBy: { createdAt: "desc" },
      take,
    });
    return rows.map(toVideoDto);
  }

  async findRow(id: string) {
    assertVideoId(id);
    const row = await this.prisma.video.findUnique({ where: { id } });
    if (!row) throw new AppError("VIDEO_NOT_FOUND");
    return row;
  }
}