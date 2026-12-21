import { describe, expect, it, vi } from "vitest";
import { AppError } from "../common/app-error";
import { loadConfig, type AppConfig } from "../config/env";
import type { InspectResult, MediaMetadata } from "../../../src/lib/inspect";
import type { YoutubeMetadataService } from "../youtube/youtube-metadata.service";
import type { MediaInspector } from "./media-inspector";
import { SourceResolverService } from "./source-resolver.service";

function config(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({ MEDIA_ALLOWED_HOSTS: "media.example.com,*.cdn.example.com", ...overrides });
}

function inspectorReturning(result: InspectResult) {
  const inspect = vi.fn(async () => result);
  return { inspector: { inspect } as unknown as MediaInspector, inspect };
}

function youtubeReturning(metadata: Awaited<ReturnType<YoutubeMetadataService["fetch"]>>) {
  const fetch = vi.fn(async () => metadata);
  return { youtube: { fetch } as unknown as YoutubeMetadataService, fetch };
}

type InspectOk = Extract<InspectResult, { ok: true }>;

const okInspect = (overrides: Partial<MediaMetadata> = {}): InspectOk => {
  const requestedUrl = overrides.requestedUrl ?? "https://media.example.com/video.mp4";
  const url = overrides.url ?? requestedUrl;
  return {
    ok: true,
    metadata: {
      requestedUrl,
      url,
      host: new URL(url).hostname,
      format: "mp4",
      mimeType: "video/mp4",
      sizeBytes: 1024,
      acceptsRanges: true,
      ...overrides,
    },
  };
};

describe("SourceResolverService", () => {
  it("returns YouTube metadata only, with no playable source or playback URL", async () => {
    const { youtube, fetch } = youtubeReturning({
      title: "A public video",
      authorName: "Channel",
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      provider: "oembed",
    });
    const { inspector, inspect } = inspectorReturning(okInspect());
    const resolver = new SourceResolverService(config(), youtube, inspector);

    const result = await resolver.resolve(" https://www.youtube.com/watch?v=dQw4w9WgXcQ ");

    expect(fetch).toHaveBeenCalledWith("dQw4w9WgXcQ");
    expect(inspect).not.toHaveBeenCalled();
    expect(result.kind).toBe("youtube");
    expect(result.playbackUrl).toBeNull();
    expect(result.playback).toMatchObject({ playable: false, reason: "YOUTUBE_REQUIRES_AUTHORIZED_SOURCE" });
    expect(result).toMatchObject({
      title: "A public video",
      authorName: "Channel",
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      videoId: "dQw4w9WgXcQ",
    });
  });

  it("still classifies a YouTube link as metadata-only when metadata lookup fails", async () => {
    const { youtube } = youtubeReturning(null);
    const { inspector } = inspectorReturning(okInspect());
    const resolver = new SourceResolverService(config(), youtube, inspector);

    const result = await resolver.resolve("https://youtu.be/dQw4w9WgXcQ");

    expect(result.kind).toBe("youtube");
    expect(result.playback.playable).toBe(false);
    expect(result.title).toBeNull();
    expect(result.playbackUrl).toBeNull();
  });

  it.each([
    "https://www.youtube.com/channel/UC1234567890abcdefghijkl",
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/shorts/abc",
  ])("rejects non-watch YouTube URLs: %s", async (url) => {
    const { youtube } = youtubeReturning(null);
    const { inspector } = inspectorReturning(okInspect());
    const resolver = new SourceResolverService(config(), youtube, inspector);

    await expect(resolver.resolve(url)).rejects.toMatchObject({ code: "YOUTUBE_LINK_UNSUPPORTED", status: 400 });
  });

  it("resolves an allowlisted direct source and maps its verified playback capability", async () => {
    const metadata = okInspect({
      requestedUrl: "https://media.example.com/master.m3u8",
      url: "https://media.example.com/master.m3u8",
      format: "hls",
      mimeType: "application/vnd.apple.mpegurl",
      sizeBytes: null,
      acceptsRanges: null,
    }).metadata;
    const { youtube } = youtubeReturning(null);
    const { inspector, inspect } = inspectorReturning({ ok: true, metadata });
    const cfg = config();
    const resolver = new SourceResolverService(cfg, youtube, inspector);

    const result = await resolver.resolve("https://media.example.com/master.m3u8");

    expect(inspect).toHaveBeenCalledWith("https://media.example.com/master.m3u8", cfg.allowedHosts);
    expect(result).toMatchObject({
      kind: "hls",
      provider: "direct",
      format: "hls",
      title: "master",
      playbackUrl: "https://media.example.com/master.m3u8",
      playback: { playable: true, protocol: "hls", format: "hls", url: "https://media.example.com/master.m3u8" },
    });
  });

  it("maps DASH and progressive formats to the right playback protocol", async () => {
    const { youtube } = youtubeReturning(null);
    const dash = inspectorReturning(
      okInspect({ requestedUrl: "https://media.example.com/a.mpd", url: "https://media.example.com/a.mpd", format: "dash", mimeType: "application/dash+xml" }),
    );
    const resolverDash = new SourceResolverService(config(), youtube, dash.inspector);
    const dashResult = await resolverDash.resolve("https://media.example.com/a.mpd");
    expect(dashResult.kind).toBe("dash");
    expect(dashResult.playback).toMatchObject({ playable: true, protocol: "dash" });

    const webm = inspectorReturning(
      okInspect({ requestedUrl: "https://media.example.com/a.webm", url: "https://media.example.com/a.webm", format: "webm", mimeType: "video/webm" }),
    );
    const resolverWebm = new SourceResolverService(config(), youtube, webm.inspector);
    const webmResult = await resolverWebm.resolve("https://media.example.com/a.webm");
    expect(webmResult.kind).toBe("webm");
    expect(webmResult.playback).toMatchObject({ playable: true, protocol: "progressive" });
  });

  it("propagates inspection failures such as host-not-allowed and unsafe targets", async () => {
    const { youtube } = youtubeReturning(null);
    for (const code of ["HOST_NOT_ALLOWED", "UNSAFE_TARGET", "UPSTREAM_TIMEOUT", "UNSUPPORTED_FORMAT"] as const) {
      const inspection = inspectorReturning({ ok: false, code });
      const resolver = new SourceResolverService(config(), youtube, inspection.inspector);
      const error = await resolver.resolve("https://evil.example/v.mp4").catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe(code);
      expect((error as AppError).status).toBe(
        code === "HOST_NOT_ALLOWED" ? 403 : code === "UPSTREAM_TIMEOUT" ? 504 : code === "UNSUPPORTED_FORMAT" ? 415 : 400,
      );
    }
  });

  it("recognizes Mux links only after the canonical playback URL passes inspection and the allowlist", async () => {
    const metadata = okInspect({
      requestedUrl: "https://stream.mux.com/abcdefghijklmnopqrstuvwxyz.m3u8",
      url: "https://stream.mux.com/abcdefghijklmnopqrstuvwxyz.m3u8",
      format: "hls",
      mimeType: "application/vnd.apple.mpegurl",
    }).metadata;
    const { youtube } = youtubeReturning(null);
    const { inspector, inspect } = inspectorReturning({ ok: true, metadata });
    const cfg = config({ MEDIA_ALLOWED_HOSTS: "stream.mux.com" });
    const resolver = new SourceResolverService(cfg, youtube, inspector);

    const result = await resolver.resolve("https://stream.mux.com/abcdefghijklmnopqrstuvwxyz");

    expect(inspect).toHaveBeenCalledWith(
      "https://stream.mux.com/abcdefghijklmnopqrstuvwxyz.m3u8",
      cfg.allowedHosts,
    );
    expect(result).toMatchObject({
      kind: "authorized_hosted",
      provider: "mux",
      providerLabel: "Mux",
      thumbnailUrl: "https://image.mux.com/abcdefghijklmnopqrstuvwxyz/thumbnail.jpg",
      playbackUrl: "https://stream.mux.com/abcdefghijklmnopqrstuvwxyz.m3u8",
      playback: { playable: true, protocol: "hls" },
    });
  });

  it("does not fabricate hosted playback when the host is not allowlisted or inspection fails", async () => {
    const { youtube } = youtubeReturning(null);
    const inspection = inspectorReturning({ ok: false, code: "HOST_NOT_ALLOWED" });
    const resolver = new SourceResolverService(config(), youtube, inspection.inspector);

    await expect(resolver.resolve("https://stream.mux.com/abcdefghijklmnopqrstuvwxyz")).rejects.toMatchObject({
      code: "HOST_NOT_ALLOWED",
    });
  });

  it("recognizes S3 and R2 base URLs as authorized hosted sources", async () => {
    const { youtube } = youtubeReturning(null);
    for (const [env, provider] of [
      [{ S3_PUBLIC_BASE_URL: "https://cdn.example.com" }, "s3"],
      [{ R2_PUBLIC_BASE_URL: "https://pub-abc.r2.dev" }, "r2"],
    ] as const) {
      const hostedUrl = provider === "s3" ? "https://cdn.example.com/library/clip.mp4" : "https://pub-abc.r2.dev/library/clip.mp4";
      const metadata = okInspect({ requestedUrl: hostedUrl, url: hostedUrl }).metadata;
      const { inspector } = inspectorReturning({ ok: true, metadata });
      const resolver = new SourceResolverService(config(env), youtube, inspector);
      const result = await resolver.resolve(hostedUrl);
      expect(result).toMatchObject({ kind: "authorized_hosted", provider, format: "mp4" });
    }
  });
});
