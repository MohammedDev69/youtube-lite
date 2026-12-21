import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../config/env";
import { rewriteMasterPlaylist, rewriteMediaPlaylist } from "../videos/playlist";
import { FfmpegService } from "./ffmpeg.service";
import { FfprobeService } from "./ffprobe.service";
import { selectRenditions } from "./presets";

const execFileAsync = promisify(execFile);

describe("real FFmpeg pipeline (uses bundled ffmpeg-static/ffprobe-static)", () => {
  const config = loadConfig({ HLS_SEGMENT_SECONDS: "2" });
  const ffmpeg = new FfmpegService(config);
  const ffprobe = new FfprobeService(config);
  let dir: string;
  let input: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "yt-lite-ffmpeg-"));
    input = path.join(dir, "input.mp4");
    await execFileAsync(
      ffmpeg.binaryPath,
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-shortest", input,
      ],
      { windowsHide: true },
    );
  }, 120_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("probes the generated source with real ffprobe", async () => {
    const probe = await ffprobe.probe(input);
    expect(probe.video).toMatchObject({ codec: "h264", width: 640, height: 360 });
    expect(probe.video?.fps).toBeCloseTo(30, 0);
    expect(probe.audio).toMatchObject({ codec: "aac", channels: 1 });
    expect(probe.durationSeconds).toBeGreaterThan(3);
    expect(probe.durationSeconds).toBeLessThan(5);
  }, 60_000);

  it("produces a real HLS ladder, master playlist, poster, and DASH manifest", async () => {
    const probe = await ffprobe.probe(input);
    const renditions = selectRenditions(probe.video!.width, probe.video!.height);
    expect(renditions.map((entry) => entry.name)).toEqual(["360p"]);

    const hlsRoot = path.join(dir, "hls");
    const progress: number[] = [];
    for (const rendition of renditions) {
      await ffmpeg.generateHlsRendition(input, path.join(hlsRoot, rendition.name), rendition, {
        durationSeconds: probe.durationSeconds,
        fps: probe.video!.fps,
        hasAudio: Boolean(probe.audio),
        onProgress: (ratio) => progress.push(ratio),
      });
    }
    const masterPath = await ffmpeg.writeMasterPlaylist(hlsRoot, renditions);

    const master = await readFile(masterPath, "utf8");
    expect(master).toContain("#EXTM3U");
    expect(master).toContain('NAME="360p"');
    expect(master).toContain("360p/index.m3u8");
    expect(master).toContain("RESOLUTION=640x360");

    const rewrittenMaster = rewriteMasterPlaylist(master, "video-id");
    expect(rewrittenMaster).toContain("/api/videos/video-id/stream/hls/360p/index.m3u8");

    const files = await readdir(path.join(hlsRoot, "360p"));
    const segments = files.filter((name) => name.endsWith(".ts")).sort();
    expect(segments.length).toBeGreaterThanOrEqual(2);
    expect(files).toContain("index.m3u8");

    const media = await readFile(path.join(hlsRoot, "360p", "index.m3u8"), "utf8");
    expect(media).toContain("#EXT-X-ENDLIST");
    expect(media).toContain("#EXTINF:");
    for (const segment of segments) expect(media).toContain(segment);
    const rewrittenMedia = rewriteMediaPlaylist(media, "video-id", "360p");
    expect(rewrittenMedia).toContain(`/api/videos/video-id/stream/hls/360p/${segments[0]}`);

    const segmentInfo = await stat(path.join(hlsRoot, "360p", segments[0]));
    expect(segmentInfo.size).toBeGreaterThan(1000);
    expect(progress.some((ratio) => ratio > 0)).toBe(true);

    const poster = path.join(dir, "poster.jpg");
    await ffmpeg.generatePoster(input, poster, probe.durationSeconds);
    expect((await stat(poster)).size).toBeGreaterThan(500);

    const dashDir = path.join(dir, "dash");
    await ffmpeg.generateDash(input, dashDir, renditions[renditions.length - 1], {
      durationSeconds: probe.durationSeconds,
      fps: probe.video!.fps,
      hasAudio: Boolean(probe.audio),
    });
    const manifest = await readFile(path.join(dashDir, "manifest.mpd"), "utf8");
    expect(manifest).toContain("<MPD");
    expect(manifest).toContain("chunk-stream");
    const dashFiles = await readdir(dashDir);
    expect(dashFiles.some((name) => name.endsWith(".m4s"))).toBe(true);
  }, 180_000);
});
