import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { Inject, Injectable } from "@nestjs/common";
import { contentTypeForFile, listLocalFiles, STORAGE_ADAPTER, type StorageAdapter, type StorageCheck, type StorageDriver } from "./storage.types";

@Injectable()
export class StorageService {
  constructor(@Inject(STORAGE_ADAPTER) private readonly adapter: StorageAdapter) {}

  get driver(): StorageDriver {
    return this.adapter.driver;
  }

  putFile(key: string, sourcePath: string, contentType?: string): Promise<void> {
    return this.adapter.putFile(key, sourcePath, contentType);
  }

  putBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
    return this.adapter.putBuffer(key, body, contentType);
  }

  getBuffer(key: string): Promise<Buffer> {
    return this.adapter.getBuffer(key);
  }

  getStream(key: string): Promise<Readable> {
    return this.adapter.getStream(key);
  }

  getLocalPath(key: string): string | null {
    return this.adapter.getLocalPath(key);
  }

  getSignedUrl(key: string, ttlSeconds: number): Promise<string | null> {
    return this.adapter.getSignedUrl(key, ttlSeconds);
  }

  publicUrl(key: string): string | null {
    return this.adapter.publicUrl(key);
  }

  exists(key: string): Promise<boolean> {
    return this.adapter.exists(key);
  }

  delete(key: string): Promise<void> {
    return this.adapter.delete(key);
  }

  deletePrefix(prefix: string): Promise<void> {
    return this.adapter.deletePrefix(prefix);
  }

  check(): Promise<StorageCheck> {
    return this.adapter.check();
  }

  async downloadToFile(key: string, destination: string): Promise<void> {
    await mkdir(path.dirname(destination), { recursive: true });
    await pipeline(await this.adapter.getStream(key), createWriteStream(destination));
  }

  /** Uploads a local directory tree below a storage prefix, preserving relative paths. */
  async putDirectory(localRoot: string, storagePrefix: string): Promise<void> {
    for (const file of await listLocalFiles(localRoot)) {
      await this.adapter.putFile(`${storagePrefix}/${file.key}`, file.path, contentTypeForFile(file.key));
    }
  }
}