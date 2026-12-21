import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { BullModule } from "@nestjs/bullmq";
import type { ConnectionOptions } from "bullmq";
import { AppConfigModule } from "./config/config.module";
import { ConfigController } from "./config/config.controller";
import type { AppConfig } from "./config/env";
import { ENV } from "./config/env";
import { AllExceptionsFilter } from "./common/all-exceptions.filter";
import { HealthController } from "./health/health.controller";
import { PrismaModule } from "./prisma/prisma.module";
import { ProcessingModule } from "./processing/processing.module";
import { RedisModule } from "./redis/redis.module";
import { StorageModule } from "./storage/storage.module";
import { VideosModule } from "./videos/videos.module";

export function redisConnectionOptions(redisUrl: string): ConnectionOptions {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}

@Module({
  imports: [
    AppConfigModule,
    BullModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [ENV],
      useFactory: (config: AppConfig) => ({ connection: redisConnectionOptions(config.REDIS_URL) }),
    }),
    PrismaModule,
    RedisModule,
    StorageModule,
    VideosModule,
    ProcessingModule,
  ],
  controllers: [HealthController, ConfigController],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}