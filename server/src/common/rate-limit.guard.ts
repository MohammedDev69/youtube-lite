import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { CacheService } from "../redis/cache.service";
import { AppError } from "./app-error";

export const RATE_LIMIT_KEY = "rate-limit-bucket";
export type RateLimitBucket = "resolve" | "upload" | "default";

export const RateLimit = (bucket: RateLimitBucket) => SetMetadata(RATE_LIMIT_KEY, bucket);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(ENV) private readonly config: AppConfig,
    private readonly cache: CacheService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const bucket = this.reflector.get<RateLimitBucket>(RATE_LIMIT_KEY, context.getHandler()) ?? "default";
    const limit =
      bucket === "resolve"
        ? this.config.RATE_LIMIT_RESOLVE
        : bucket === "upload"
          ? this.config.RATE_LIMIT_UPLOAD
          : this.config.RATE_LIMIT_DEFAULT;

    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const key = `youtube-lite:rate:${bucket}:${request.ip ?? "unknown"}`;
    const result = await this.cache.incrementWindow(key, this.config.RATE_LIMIT_WINDOW_SECONDS);

    response.setHeader("X-RateLimit-Limit", String(limit));
    response.setHeader("X-RateLimit-Remaining", String(Math.max(0, limit - result.count)));
    if (result.count > limit) {
      response.setHeader("Retry-After", String(result.ttlSeconds));
      throw new AppError("RATE_LIMITED");
    }
    return true;
  }
}