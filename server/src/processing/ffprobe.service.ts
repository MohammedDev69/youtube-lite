import { access } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Inject, Injectable } from "@nestjs/common";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";

const execFileAsync = promisify(execFile);

export interface VideoStreamInfo {
  codec: string;
  width: number;
  height: number;
  bitRate: number | null;
  fps: number;
}

export interface AudioStreamInfo {
  codec: string;
  channels: number | null;
  sampleRate: number | null;
  bitRate: number | null;
}

export interface MediaProbe {
  container: string;
  durationSeconds: number;
  sizeBytes: number;
  bitRate: number | null;
  video: VideoStreamInfo | null;
  audio: AudioStreamInfo | null;
}

interface RawStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  bit_rate?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  channels?: number;
  sample_rate?: string;
  disposition?: { attached_pic?: number };
}

export function resolveFfmpegPath(config: AppConfig): string {
  return config.FFMPEG_PATH ?? ffmpegStatic ?? "ffmpeg";
}

export function resolveFfprobePath(config: AppConfig): string {
  return config.FFPROBE_PATH ?? ffprobeStatic.path ?? "ffprobe";
}

function parseNumber(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseFps(raw: string | undefined): number {
  if (!raw) return 30;
  const [numerator, denominator] = raw.split("/").map(Number);
  const fps = denominator ? numerator / denominator : numerator;
  return Number.isFinite(fps) && fps > 0 && fps <= 240 ? fps : 30;
}

/** Parses the JSON emitted by ffprobe into the fields the processing pipeline needs. */
export function parseProbeOutput(payload: unknown): MediaProbe {
  if (typeof payload !== "object" || payload === null) throw new Error("ffprobe returned no JSON");
  const record = payload as { format?: Record<string, unknown>; streams?: RawStream[] };
  const streams = Array.isArray(record.streams) ? record.streams : [];
  const videoStream = streams.find(
    (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
  );
  const audioStream = streams.find((stream) => stream.codec_type === "audio");

  const duration =
    parseNumber(record.format?.duration) ??
    parseNumber(videoStream && "duration" in videoStream ? (videoStream as { duration?: string }).duration : null);

  const video =
    videoStream && videoStream.width && videoStream.height
      ? {
          codec: videoStream.codec_name ?? "unknown",
          width: videoStream.width,
          height: videoStream.height,
          bitRate: parseNumber(videoStream.bit_rate),
          fps: parseFps(videoStream.avg_frame_rate ?? videoStream.r_frame_rate),
        }
      : null;

  return {
    container: typeof record.format?.format_name === "string" ? record.format.format_name : "unknown",
    durationSeconds: duration ?? 0,
    sizeBytes: parseNumber(record.format?.size) ?? 0,
    bitRate: parseNumber(record.format?.bit_rate),
    video,
    audio: audioStream
      ? {
          codec: audioStream.codec_name ?? "unknown",
          channels: typeof audioStream.channels === "number" ? audioStream.channels : null,
          sampleRate: parseNumber(audioStream.sample_rate),
          bitRate: parseNumber(audioStream.bit_rate),
        }
      : null,
  };
}

@Injectable()
export class FfprobeService {
  constructor(@Inject(ENV) private readonly config: AppConfig) {}

  get binaryPath(): string {
    return resolveFfprobePath(this.config);
  }

  async isAvailable(): Promise<boolean> {
    try {
      await access(this.binaryPath);
      return true;
    } catch {
      return false;
    }
  }

  async probe(filePath: string): Promise<MediaProbe> {
    const { stdout } = await execFileAsync(
      this.binaryPath,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
      { timeout: 30_000, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
    );
    return parseProbeOutput(JSON.parse(stdout));
  }
}