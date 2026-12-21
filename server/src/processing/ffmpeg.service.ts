import { spawn } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AppConfig } from "../config/env";
import { ENV } from "../config/env";
import type { PlannedRendition } from "./presets";
import { resolveFfmpegPath } from "./ffprobe.service";

interface RunOptions {
  durationSeconds: number;
  onProgress?: (ratio: number) => void;
  timeoutMs?: number;
  /** Working directory for ffmpeg; DASH resolves its segment names relative to cwd. */
  cwd?: string;
}

const MAX_STDERR = 8 * 1024;

@Injectable()
export class FfmpegService {
  private readonly logger = new Logger("FfmpegService");

  constructor(@Inject(ENV) private readonly config: AppConfig) {}

  get binaryPath(): string {
    return resolveFfmpegPath(this.config);
  }

  async isAvailable(): Promise<boolean> {
    try {
      await access(this.binaryPath);
      return true;
    } catch {
      return false;
    }
  }

  private buildVideoArgs(rendition: PlannedRendition, hasAudio: boolean, fps: number): string[] {
    const maxRate = Math.round(rendition.videoKbps * 1.07);
    const bufferSize = Math.round(rendition.videoKbps * 1.5);
    const gop = Math.max(1, Math.round(fps * this.config.HLS_SEGMENT_SECONDS));
    return [
      "-map",
      "0:v:0",
      "-vf",
      `scale=-2:${rendition.height}`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-profile:v",
      "main",
      "-pix_fmt",
      "yuv420p",
      "-b:v",
      `${rendition.videoKbps}k`,
      "-maxrate",
      `${maxRate}k`,
      "-bufsize",
      `${bufferSize}k`,
      "-g",
      String(gop),
      "-keyint_min",
      String(gop),
      "-sc_threshold",
      "0",
      "-force_key_frames",
      `expr:gte(t,n_forced*${this.config.HLS_SEGMENT_SECONDS})`,
      ...(hasAudio
        ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", `${rendition.audioKbps}k`, "-ac", "2", "-ar", "48000"]
        : ["-an"]),
      "-sn",
      "-dn",
    ];
  }

  async generateHlsRendition(
    inputPath: string,
    outputDir: string,
    rendition: PlannedRendition,
    options: { durationSeconds: number; fps: number; hasAudio: boolean; onProgress?: (ratio: number) => void },
  ): Promise<string> {
    await mkdir(outputDir, { recursive: true });
    const playlistPath = path.join(outputDir, "index.m3u8");
    await this.run(
      [
        ...this.buildVideoArgs(rendition, options.hasAudio, options.fps),
        "-f",
        "hls",
        "-hls_time",
        String(this.config.HLS_SEGMENT_SECONDS),
        "-hls_playlist_type",
        "vod",
        "-hls_flags",
        "independent_segments",
        "-hls_segment_filename",
        path.join(outputDir, "seg_%05d.ts"),
        playlistPath,
      ],
      {
        durationSeconds: options.durationSeconds,
        onProgress: options.onProgress,
        timeoutMs: this.timeoutFor(options.durationSeconds),
      },
      inputPath,
    );
    return playlistPath;
  }

  async writeMasterPlaylist(outputDir: string, renditions: readonly PlannedRendition[]): Promise<string> {
    const lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"];
    for (const rendition of renditions) {
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${rendition.bandwidth},AVERAGE-BANDWIDTH=${rendition.bandwidth},RESOLUTION=${rendition.width}x${rendition.height},NAME="${rendition.name}"`,
        `${rendition.name}/index.m3u8`,
      );
    }
    const masterPath = path.join(outputDir, "master.m3u8");
    await writeFile(masterPath, `${lines.join("\n")}\n`, "utf8");
    return masterPath;
  }

  async generateDash(
    inputPath: string,
    outputDir: string,
    rendition: PlannedRendition,
    options: { durationSeconds: number; fps: number; hasAudio: boolean; onProgress?: (ratio: number) => void },
  ): Promise<string> {
    await mkdir(outputDir, { recursive: true });
    const manifestPath = path.join(outputDir, "manifest.mpd");
    await this.run(
      [
        ...this.buildVideoArgs(rendition, options.hasAudio, options.fps),
        "-f",
        "dash",
        "-seg_duration",
        String(this.config.HLS_SEGMENT_SECONDS),
        "-use_template",
        "1",
        "-use_timeline",
        "1",
        "-init_seg_name",
        "init-stream$RepresentationID$.m4s",
        "-media_seg_name",
        "chunk-stream$RepresentationID$-$Number%05d$.m4s",
        "-adaptation_sets",
        options.hasAudio ? "id=0,streams=v id=1,streams=a" : "id=0,streams=v",
        manifestPath,
      ],
      {
        durationSeconds: options.durationSeconds,
        onProgress: options.onProgress,
        timeoutMs: this.timeoutFor(options.durationSeconds),
        cwd: outputDir,
      },
      inputPath,
    );
    return manifestPath;
  }

  async generatePoster(inputPath: string, outputPath: string, durationSeconds: number): Promise<void> {
    await mkdir(path.dirname(outputPath), { recursive: true });
    const seek = durationSeconds > 0 ? Math.min(1, durationSeconds / 2).toFixed(2) : "0";
    await this.run(
      ["-ss", seek, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", outputPath],
      { durationSeconds: 0, timeoutMs: 60_000 },
      inputPath,
    );
  }

  private timeoutFor(durationSeconds: number): number {
    return Math.min(3 * 60 * 60 * 1000, Math.max(120_000, Math.round(durationSeconds * 4_000) + 60_000));
  }

  private run(args: string[], options: RunOptions, inputPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        this.binaryPath,
        ["-y", "-hide_banner", "-loglevel", "error", "-nostdin", "-progress", "pipe:1", "-i", inputPath, ...args],
        { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, cwd: options.cwd },
      );

      let stderr = "";
      let settled = false;
      let partial = "";
      let lastRatio = 0;
      let lastEmitted = 0;

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          if (stderr.trim() !== "") this.logger.error(`ffmpeg: ${stderr.slice(-MAX_STDERR)}`);
          reject(error);
        } else {
          resolve();
        }
      };

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(new Error("ffmpeg timed out"));
      }, options.timeoutMs ?? this.timeoutFor(options.durationSeconds));

      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        partial += chunk;
        const lines = partial.split("\n");
        partial = lines.pop() ?? "";
        for (const line of lines) {
          const [key, value] = line.trim().split("=");
          if (key !== "out_time_us" && key !== "out_time_ms") continue;
          const microseconds = Number(value);
          if (!Number.isFinite(microseconds) || options.durationSeconds <= 0 || !options.onProgress) continue;
          const ratio = Math.max(0, Math.min(1, microseconds / 1_000_000 / options.durationSeconds));
          if (ratio < lastRatio) continue;
          lastRatio = ratio;
          const now = Date.now();
          if (ratio >= 1 || now - lastEmitted >= 1_000) {
            lastEmitted = now;
            options.onProgress(ratio);
          }
        }
      });

      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-MAX_STDERR);
      });

      child.on("error", (error) => finish(error instanceof Error ? error : new Error("ffmpeg failed to start")));
      child.on("close", (code) => {
        if (settled) return;
        if (code === 0) finish();
        else finish(new Error(`ffmpeg exited with code ${code ?? "unknown"}`));
      });
    });
  }
}