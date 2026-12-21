import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  assertSafeStorageKey,
  contentTypeForFile,
  type StorageAdapter,
  type StorageCheck,
  type StorageDriver,
} from "./storage.types";

export interface S3AdapterOptions {
  driver: "s3" | "r2";
  bucket: string;
  region: string;
  endpoint: string | null;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  cdnBaseUrl: string | null;
}

export class S3StorageAdapter implements StorageAdapter {
  readonly driver: StorageDriver;
  private readonly client: S3Client;

  constructor(private readonly options: S3AdapterOptions) {
    this.driver = options.driver;
    this.client = new S3Client({
      region: options.region,
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      forcePathStyle: options.forcePathStyle,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    });
  }

  async putFile(key: string, sourcePath: string, contentType?: string): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: key,
        Body: createReadStream(sourcePath),
        ContentType: contentType ?? contentTypeForFile(key),
      }),
    );
  }

  async putBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async getBuffer(key: string): Promise<Buffer> {
    assertSafeStorageKey(key);
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: key }));
    if (!response.Body) throw new Error("Storage object has no body");
    return Buffer.from(await response.Body.transformToByteArray());
  }

  async getStream(key: string): Promise<Readable> {
    assertSafeStorageKey(key);
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: key }));
    if (!response.Body) throw new Error("Storage object has no body");
    return response.Body as Readable;
  }

  getLocalPath(): null {
    return null;
  }

  async getSignedUrl(key: string, ttlSeconds: number): Promise<string> {
    assertSafeStorageKey(key);
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.options.bucket, Key: key }), {
      expiresIn: ttlSeconds,
    });
  }

  publicUrl(key: string): string | null {
    return this.options.cdnBaseUrl ? `${this.options.cdnBaseUrl}/${key}` : null;
  }

  async exists(key: string): Promise<boolean> {
    assertSafeStorageKey(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }));
  }

  async deletePrefix(prefix: string): Promise<void> {
    assertSafeStorageKey(prefix);
    let continuationToken: string | undefined;
    do {
      const listed = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.options.bucket,
          Prefix: `${prefix}/`,
          ContinuationToken: continuationToken,
        }),
      );
      const objects = (listed.Contents ?? [])
        .map((object) => object.Key)
        .filter((key): key is string => typeof key === "string");
      for (let index = 0; index < objects.length; index += 1000) {
        const batch = objects.slice(index, index + 1000);
        if (batch.length === 0) continue;
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.options.bucket,
            Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
          }),
        );
      }
      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);
  }

  async check(): Promise<StorageCheck> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket }));
      return { ok: true, detail: null };
    } catch {
      return { ok: false, detail: "object storage bucket is not reachable" };
    }
  }
}