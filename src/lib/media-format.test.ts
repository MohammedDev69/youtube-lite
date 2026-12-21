import { describe, expect, it } from "vitest";
import {
  acceptsRangesHeader,
  extensionFromPath,
  formatBitrate,
  formatBytes,
  formatDuration,
  formatFromExtension,
  formatFromMime,
  formatResolution,
  isUnsupportedExtension,
  normalizeContentType,
  parseContentLength,
} from "./media-format";

describe("MIME and extension detection", () => {
  it("normalizes content types", () => {
    expect(normalizeContentType('Video/MP4; codecs="avc1.42E01E"')).toBe("video/mp4");
    expect(normalizeContentType(" application/vnd.apple.mpegurl ; charset=utf-8")).toBe("application/vnd.apple.mpegurl");
    expect(normalizeContentType(null)).toBe("");
  });

  it("maps accepted MIME types to formats", () => {
    expect(formatFromMime("video/mp4")).toBe("mp4");
    expect(formatFromMime("video/webm; codecs=vp9")).toBe("webm");
    for (const mime of [
      "application/vnd.apple.mpegurl",
      "application/x-mpegURL",
      "audio/mpegurl",
      "audio/x-mpegurl",
      "application/mpegurl",
    ]) {
      expect(formatFromMime(mime), mime).toBe("hls");
    }
  });

  it("rejects unrelated, missing, and loosely related MIME types", () => {
    for (const mime of [
      "text/html",
      "application/json",
      "application/octet-stream",
      "video/x-matroska",
      "video/quicktime",
      "audio/mpeg",
      "",
      null,
      undefined,
    ]) {
      expect(formatFromMime(mime), String(mime)).toBeNull();
    }
  });

  it("detects formats from the last path segment only", () => {
    expect(formatFromExtension("/a/b/movie.mp4")).toBe("mp4");
    expect(formatFromExtension("/a/b/movie.WEBM")).toBe("webm");
    expect(formatFromExtension("/a/b/master.m3u8")).toBe("hls");
    expect(formatFromExtension("/movie.mp4/thumb.jpg")).toBeNull();
    expect(formatFromExtension("/movie")).toBeNull();
    expect(formatFromExtension("/.mp4")).toBeNull();
    expect(formatFromExtension("/movie.mp4.")).toBeNull();
    expect(extensionFromPath("/dir.with.dots/file")).toBe("");
  });

  it("flags known unsupported extensions but leaves unknown ones for MIME inspection", () => {
    expect(isUnsupportedExtension("/movie.mkv")).toBe(true);
    expect(isUnsupportedExtension("/movie.MOV")).toBe(true);
    expect(isUnsupportedExtension("/page.html")).toBe(true);
    expect(isUnsupportedExtension("/stream/abc123")).toBe(false);
    expect(isUnsupportedExtension("/stream.mp4")).toBe(false);
  });
});

describe("header parsing", () => {
  it("parses Accept-Ranges conservatively", () => {
    expect(acceptsRangesHeader("bytes")).toBe(true);
    expect(acceptsRangesHeader("Bytes, something")).toBe(true);
    expect(acceptsRangesHeader("none")).toBe(false);
    expect(acceptsRangesHeader("")).toBeNull();
    expect(acceptsRangesHeader(null)).toBeNull();
  });

  it("parses only non-negative integer Content-Length values", () => {
    expect(parseContentLength("1128375")).toBe(1128375);
    expect(parseContentLength("0")).toBe(0);
    expect(parseContentLength("-5")).toBeNull();
    expect(parseContentLength("12.5")).toBeNull();
    expect(parseContentLength("12, 12")).toBeNull();
    expect(parseContentLength("999999999999999999999999")).toBeNull();
    expect(parseContentLength(null)).toBeNull();
  });
});

describe("display formatting", () => {
  it("formats durations", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(9.9)).toBe("0:09");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(3661)).toBe("1:01:01");
    expect(formatDuration(Infinity)).toBe("—");
    expect(formatDuration(NaN)).toBe("—");
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(-1)).toBe("—");
  });

  it("formats byte sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1128375)).toBe("1.1 MB");
    expect(formatBytes(554058)).toBe("541 KB");
    expect(formatBytes(5 * 1024 ** 3)).toBe("5.0 GB");
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(-1)).toBe("—");
  });

  it("formats bitrates and resolutions without inventing values", () => {
    expect(formatBitrate(6_220_000)).toBe("6.2 Mbps");
    expect(formatBitrate(128_000)).toBe("128 kbps");
    expect(formatBitrate(0)).toBe("");
    expect(formatResolution(1920, 1080)).toBe("1920 × 1080");
    expect(formatResolution(0, 0)).toBeNull();
    expect(formatResolution(null, 720)).toBeNull();
  });
});
