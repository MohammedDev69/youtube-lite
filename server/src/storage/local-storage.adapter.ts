import { createReadStream } from "node:fs";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import {
  assertSafeStorageKey,
  type StorageAdapter,
  type StorageCheck,
  type StorageDriver,
} from "./storage.types";

export class LocalStorageAdapter implements StorageAdapter {
  readonly driver: StorageDriver = "local";

  constructor(
    private readonly root: string,
    private readonly cdnBaseUrl: string | null,
  ) {}

  private resolveKey(key: string): string {
    assertSafeStorageKey(key);
    const resolved = path.resolve(this.root, key);
    if (resolved !== this.root && !resolved.startsWith(`${this.root}${path.sep}`)) {
      throw new Error("Invalid storage key");
    }
    return resolved;
  }

  async putFile(key: string, sourcePath: string): Promise<void> {
    const target = this.resolveKey(key);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(sourcePath, target);
  }

  async putBuffer(key: string, body: Buffer): Promise<void> {
    const target = this.resolveKey(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, body);
  }

  async getBuffer(key: string): Promise<Buffer> {
    return readFile(this.resolveKey(key));
  }

  async getStream(key: string): Promise<Readable> {
    return createReadStream(this.resolveKey(key));
  }

  getLocalPath(key: string): string {
    return this.resolveKey(key);
  }

  async getSignedUrl(): Promise<string | null> {
    return null;
  }

  publicUrl(key: string): string | null {
    return this.cdnBaseUrl ? `${this.cdnBaseUrl}/${key}` : null;
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(this.resolveKey(key));
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolveKey(key), { force: true, recursive: false });
  }

  async deletePrefix(prefix: string): Promise<void> {
    assertSafeStorageKey(prefix);
    await rm(this.resolveKey(prefix), { force: true, recursive: true });
  }

  async check(): Promise<StorageCheck> {
    try {
      await mkdir(this.root, { recursive: true });
      await access(this.root);
      return { ok: true, detail: null };
    } catch {
      return { ok: false, detail: "local storage directory is not writable" };
    }
  }
}