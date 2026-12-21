import { Global, Inject, Module } from "@nestjs/common";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import { LocalStorageAdapter } from "./local-storage.adapter";
import { S3StorageAdapter } from "./s3-storage.adapter";
import { StorageService } from "./storage.service";
import { STORAGE_ADAPTER, type StorageAdapter } from "./storage.types";

export function createStorageAdapter(config: AppConfig): StorageAdapter {
  if (config.STORAGE_DRIVER === "local") {
    return new LocalStorageAdapter(config.storageLocalDir, config.cdnBaseUrl);
  }

  const missing = [
    ["S3_BUCKET", config.S3_BUCKET],
    ["S3_ACCESS_KEY_ID", config.S3_ACCESS_KEY_ID],
    ["S3_SECRET_ACCESS_KEY", config.S3_SECRET_ACCESS_KEY],
    ...(config.STORAGE_DRIVER === "r2" ? [["S3_ENDPOINT", config.S3_ENDPOINT] as const] : []),
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`Storage driver "${config.STORAGE_DRIVER}" requires: ${missing.join(", ")}`);
  }

  return new S3StorageAdapter({
    driver: config.STORAGE_DRIVER,
    bucket: config.S3_BUCKET as string,
    region: config.STORAGE_DRIVER === "r2" ? "auto" : config.S3_REGION,
    endpoint: config.S3_ENDPOINT ?? null,
    accessKeyId: config.S3_ACCESS_KEY_ID as string,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY as string,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    cdnBaseUrl: config.cdnBaseUrl,
  });
}

@Global()
@Module({
  providers: [
    {
      provide: STORAGE_ADAPTER,
      useFactory: (config: AppConfig) => createStorageAdapter(config),
      inject: [ENV],
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}