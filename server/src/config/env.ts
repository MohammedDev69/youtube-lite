import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { parseAllowedHosts } from "../../../src/lib/allowed-hosts";
import { parsePublicBaseUrls } from "../../../src/lib/hosted-sources";

export const ENV = Symbol("APP_CONFIG");

const DEFAULT_MEDIA_HOSTS = [
  "interactive-examples.mdn.mozilla.net",
  "test-streams.mux.dev",
  "dash.akamaized.net",
  "stream.mux.com",
  "*.cloudflarestream.com",
];

const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === "" ? undefined : value));

const csv = (fallback = "") =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
    );

const boolean = (fallback: boolean) =>
  z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((value) => {
      if (value === undefined) return fallback;
      if (typeof value === "boolean") return value;
      return value === "true" || value === "1";
    });

const integer = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const optionalPort = z.coerce.number().int().min(1).max(65535).default(4000);

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: optionalPort,
  WEB_ORIGIN: csv("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://youtube_lite:youtube_lite@localhost:5432/youtube_lite?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  TRUST_PROXY: boolean(false),

  MEDIA_ALLOWED_HOSTS: z.string().optional(),
  S3_PUBLIC_BASE_URL: optionalString,
  R2_PUBLIC_BASE_URL: optionalString,
  CDN_BASE_URL: optionalString,

  STORAGE_DRIVER: z.enum(["local", "s3", "r2"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default(".data/storage"),
  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_FORCE_PATH_STYLE: boolean(false),

  YOUTUBE_API_KEY: optionalString,

  MAX_UPLOAD_BYTES: integer(2 * 1024 * 1024 * 1024, 1024, 8 * 1024 * 1024 * 1024),
  MAX_SUBTITLE_BYTES: integer(1024 * 1024, 128, 8 * 1024 * 1024),
  MAX_DURATION_SECONDS: integer(2 * 60 * 60, 1, 24 * 60 * 60),
  UPLOAD_TEMP_DIR: z.string().default(path.join(os.tmpdir(), "youtube-lite-uploads")),
  WORK_DIR: z.string().default(path.join(os.tmpdir(), "youtube-lite-work")),
  KEEP_SOURCE: boolean(false),

  FFMPEG_PATH: optionalString,
  FFPROBE_PATH: optionalString,
  HLS_SEGMENT_SECONDS: integer(6, 2, 12),
  ENABLE_DASH: boolean(false),
  WORKER_CONCURRENCY: integer(1, 1, 8),

  RESOLVE_CACHE_TTL_SECONDS: integer(300, 0, 86_400),
  RATE_LIMIT_WINDOW_SECONDS: integer(60, 10, 3600),
  RATE_LIMIT_RESOLVE: integer(30, 1, 10_000),
  RATE_LIMIT_UPLOAD: integer(10, 1, 10_000),
  RATE_LIMIT_DEFAULT: integer(120, 1, 100_000),

  SWAGGER_ENABLED: boolean(true),
});

export type AppConfig = z.infer<typeof rawEnvSchema> & {
  allowedHosts: string[];
  s3PublicBaseUrls: string[];
  r2PublicBaseUrls: string[];
  storageLocalDir: string;
  uploadTempDir: string;
  workDir: string;
  cdnBaseUrl: string | null;
};

export function loadConfig(source: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = rawEnvSchema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid server configuration: ${fields}`);
  }

  const env = parsed.data;
  const resolveDir = (value: string) => path.resolve(process.cwd(), value);

  return {
    ...env,
    allowedHosts: parseAllowedHosts(env.MEDIA_ALLOWED_HOSTS, DEFAULT_MEDIA_HOSTS),
    s3PublicBaseUrls: parsePublicBaseUrls(env.S3_PUBLIC_BASE_URL),
    r2PublicBaseUrls: parsePublicBaseUrls(env.R2_PUBLIC_BASE_URL),
    storageLocalDir: resolveDir(env.STORAGE_LOCAL_DIR),
    uploadTempDir: resolveDir(env.UPLOAD_TEMP_DIR),
    workDir: resolveDir(env.WORK_DIR),
    cdnBaseUrl: env.CDN_BASE_URL ? env.CDN_BASE_URL.replace(/\/+$/, "") : null,
  };
}

export { DEFAULT_MEDIA_HOSTS };