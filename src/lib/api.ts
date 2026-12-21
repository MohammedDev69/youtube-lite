import { z } from "zod";
import {
  configResponseSchema,
  resolveResponseSchema,
  videoSchema,
  videoStatusResponseSchema,
  videosListResponseSchema,
  type ConfigResponse,
  type ResolveResponse,
  type VideoDto,
  type VideoStatusResponse,
} from "./contracts";
import { errorCodeFromPayload, getErrorCopy, type MediaErrorCode } from "./media-errors";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: MediaErrorCode; message: string };

const REQUEST_TIMEOUT_MS = 25_000;

function failure(payload: unknown, fallbackMessage?: string): ApiResult<never> {
  const code = errorCodeFromPayload(payload);
  const raw =
    typeof payload === "object" && payload !== null
      ? (payload as { error?: { message?: unknown } }).error?.message
      : undefined;
  const message =
    typeof raw === "string" && raw.trim() !== "" ? raw : (fallbackMessage ?? getErrorCopy(code).message);
  return { ok: false, code, message };
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(path, { ...init, signal: controller.signal, cache: "no-store" });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) return failure(payload);
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return failure(null);
    return { ok: true, data: parsed.data };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    const code: MediaErrorCode = aborted ? "UPSTREAM_TIMEOUT" : "NETWORK_ERROR";
    return { ok: false, code, message: getErrorCopy(code).message };
  } finally {
    clearTimeout(timer);
  }
}

export function resolveVideo(url: string): Promise<ApiResult<ResolveResponse>> {
  return request("/api/videos/resolve", resolveResponseSchema, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

export function listVideos(limit = 12): Promise<ApiResult<VideoDto[]>> {
  return request(`/api/videos?limit=${limit}`, videosListResponseSchema).then((result) =>
    result.ok ? { ok: true as const, data: result.data.items } : result,
  );
}

export function getVideo(id: string): Promise<ApiResult<VideoDto>> {
  return request(`/api/videos/${encodeURIComponent(id)}`, videoSchema);
}

export function getVideoStatus(id: string): Promise<ApiResult<VideoStatusResponse>> {
  return request(`/api/videos/${encodeURIComponent(id)}/status`, videoStatusResponseSchema);
}

export function getConfig(): Promise<ApiResult<ConfigResponse>> {
  return request("/api/config", configResponseSchema);
}

export interface UploadInput {
  file: File;
  title?: string;
  subtitleFile?: File | null;
  subtitleLanguage?: string;
  subtitleLabel?: string;
}

/**
 * Uploads through XMLHttpRequest (fetch has no upload progress) and returns the
 * same result shape as the JSON client. Large files may take minutes.
 */
export function uploadVideo(
  input: UploadInput,
  onProgress?: (ratio: number) => void,
): Promise<ApiResult<VideoDto>> {
  const form = new FormData();
  form.append("file", input.file);
  if (input.title?.trim()) form.append("title", input.title.trim());
  if (input.subtitleFile) {
    form.append("subtitle", input.subtitleFile);
    if (input.subtitleLanguage) form.append("subtitleLanguage", input.subtitleLanguage);
    if (input.subtitleLabel) form.append("subtitleLabel", input.subtitleLabel);
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/videos/upload");
    xhr.timeout = 30 * 60 * 1000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const parsed = videoSchema.safeParse(payload);
        resolve(parsed.success ? { ok: true, data: parsed.data } : failure(null));
        return;
      }
      resolve(failure(payload));
    };
    xhr.onerror = () => resolve(failure(null));
    xhr.ontimeout = () =>
      resolve({ ok: false, code: "UPSTREAM_TIMEOUT", message: getErrorCopy("UPSTREAM_TIMEOUT").message });
    xhr.onabort = () => resolve(failure(null, "The upload was cancelled."));
    xhr.send(form);
  });
}