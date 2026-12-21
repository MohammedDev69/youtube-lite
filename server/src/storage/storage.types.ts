import type { Readable } from "node:stream";

export const STORAGE_ADAPTER = Symbol("STORAGE_ADAPTER");

export type StorageDriver = "local" | "s3" | "r2";

export interface StorageCheck {
  ok: boolean;
  detail: string | null;
}

export interface StorageAdapter {
  readonly driver: StorageDriver;
  putFile(key: string, sourcePath: string, contentType?: string): Promise<void>;
  putBuffer(key: string, body: Buffer, contentType: string): Promise<void>;
  getBuffer(key: string): Promise<Buffer>;
  getStream(key: string): Promise<Readable>;
  /** Absolute local path for zero-copy serving, or null when the adapter is remote. */
  getLocalPath(key: string): string | null;
  /** Signed URL for private object storage, or null when the adapter does not sign. */
  getSignedUrl(key: string, ttlSeconds: number): Promise<string | null>;
  /** Public CDN URL when one is configured, otherwise null. */
  publicUrl(key: string): string | null;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  check(): Promise<StorageCheck>;
}

export function assertSafeStorageKey(key: string): void {
  if (
    key === "" ||
    key.length > 1024 ||
    key.startsWith("/") ||
    key.includes("\\") ||
    key.includes("\0") ||
    /[\u0000-\u001f\u007f]/.test(key) ||
    key.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error("Invalid storage key");
  }
}

export function contentTypeForFile(fileName: string): string {
  const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
  switch (extension) {
    case "m3u8":
      return "application/vnd.apple.mpegurl";
    case "ts":
      return "video/mp2t";
    case "m4s":
      return "video/iso.segment";
    case "mpd":
      return "application/dash+xml";
    case "mp4":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mkv":
      return "video/x-matroska";
    case "mov":
      return "video/quicktime";
    case "m4v":
      return "video/x-m4v";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "vtt":
      return "text/vtt; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

/** Recursively lists files inside a local directory as storage-relative keys. */
export async function listLocalFiles(root: string, prefix = ""): Promise<Array<{ key: string; path: string }>> {
  const { readdir, stat } = await import("node:fs/promises");
  const path = await import("node:path");
  const entries = await readdir(path.join(root, prefix), { withFileTypes: true });
  const files: Array<{ key: string; path: string }> = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(root, relative);
    if (entry.isDirectory()) files.push(...(await listLocalFiles(root, relative)));
    else if ((await stat(absolute)).isFile()) files.push({ key: relative, path: absolute });
  }
  return files;
}