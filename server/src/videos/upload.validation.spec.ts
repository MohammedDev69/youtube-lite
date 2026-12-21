import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  sanitizeTitle,
  sniffContainer,
  validateDeclaredUpload,
  validateSubtitleFile,
} from "./upload.validation";

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "yt-lite-upload-test-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("validateDeclaredUpload", () => {
  it.each([
    ["clip.mp4", "video/mp4", "mp4"],
    ["clip.MOV", "video/quicktime", "mp4"],
    ["clip.m4v", "video/x-m4v", "mp4"],
    ["clip.webm", "video/webm", "webm"],
    ["clip.mkv", "video/x-matroska", "webm"],
    ["clip.mp4", "", "mp4"],
  ])("accepts %s (%s)", (name, mime, expected) => {
    expect(validateDeclaredUpload(name, mime)).toBe(expected);
  });

  it("rejects unsupported extensions and mismatched MIME types", () => {
    expect(() => validateDeclaredUpload("clip.exe", "video/mp4")).toThrow();
    expect(() => validateDeclaredUpload("clip.avi", "video/x-msvideo")).toThrow();
    expect(() => validateDeclaredUpload("clip.mp4", "text/html")).toThrow();
    expect(() => validateDeclaredUpload("clip.mp4", "image/png")).toThrow();
  });
});

describe("sniffContainer", () => {
  it("recognizes ISO-BMFF (MP4/MOV) and EBML (WebM/MKV) magic bytes", async () => {
    const mp4 = path.join(dir, "fake.mp4");
    await writeFile(mp4, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(32)]));
    expect(await sniffContainer(mp4)).toBe("mp4");

    const webm = path.join(dir, "fake.webm");
    await writeFile(webm, Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(32)]));
    expect(await sniffContainer(webm)).toBe("webm");
  });

  it("rejects files that only pretend to be video", async () => {
    const fake = path.join(dir, "fake.mp4");
    await writeFile(fake, "this is not a video file at all");
    expect(await sniffContainer(fake)).toBeNull();

    const short = path.join(dir, "short.mp4");
    await writeFile(short, Buffer.from([0, 0]));
    expect(await sniffContainer(short)).toBeNull();
  });
});

describe("sanitizeTitle", () => {
  it("cleans control characters and limits length", () => {
    expect(sanitizeTitle("  My\u0000 video\u001f title  ", "fallback.mp4")).toBe("My video title");
    expect(sanitizeTitle("x".repeat(300), "fallback.mp4")).toHaveLength(140);
  });

  it("derives a readable title from the file name when none is given", () => {
    expect(sanitizeTitle(undefined, "my-holiday_clip.final.mp4")).toBe("my holiday clip.final");
    expect(sanitizeTitle("   ", "-_.mp4")).toBe("Untitled video");
  });
});

describe("validateSubtitleFile", () => {
  const fields = { subtitleLanguage: "en", subtitleLabel: "English" };

  it("accepts a UTF-8 WebVTT file", async () => {
    const file = path.join(dir, "subs.vtt");
    const body = "\uFEFFWEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n";
    await writeFile(file, body, "utf8");
    const result = await validateSubtitleFile(
      { path: file, size: Buffer.byteLength(body), originalname: "subs.vtt" },
      1024 * 1024,
      fields,
    );
    expect(result.language).toBe("en");
    expect(result.label).toBe("English");
    expect(result.buffer.toString("utf8")).toContain("WEBVTT");
  });

  it("rejects wrong extensions, wrong headers, oversized files, and binary content", async () => {
    const srt = path.join(dir, "subs.srt");
    await writeFile(srt, "1\n00:00:00,000 --> 00:00:01,000\nHello\n");
    await expect(
      validateSubtitleFile({ path: srt, size: 40, originalname: "subs.srt" }, 1024, fields),
    ).rejects.toThrow();

    const notVtt = path.join(dir, "not.vtt");
    await writeFile(notVtt, "1\n00:00:00,000 --> 00:00:01,000\nHello\n");
    await expect(
      validateSubtitleFile({ path: notVtt, size: 40, originalname: "not.vtt" }, 1024, fields),
    ).rejects.toThrow();

    const binary = path.join(dir, "binary.vtt");
    await writeFile(binary, Buffer.from([0x57, 0x45, 0x42, 0x56, 0x54, 0x54, 0xff, 0xfe]));
    await expect(
      validateSubtitleFile({ path: binary, size: 8, originalname: "binary.vtt" }, 1024, fields),
    ).rejects.toThrow();

    await expect(
      validateSubtitleFile({ path: notVtt, size: 5000, originalname: "not.vtt" }, 1024, fields),
    ).rejects.toThrow();
  });
});