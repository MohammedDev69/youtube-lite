import { describe, expect, it } from "vitest";
import { isSafeRendition, isSafeSegmentName, rewriteMasterPlaylist, rewriteMediaPlaylist } from "./playlist";

describe("playlist rewriting", () => {
  it("points every variant playlist in a master playlist at the API stream routes", () => {
    const master = [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      "#EXT-X-STREAM-INF:BANDWIDTH=896000,RESOLUTION=640x360,NAME=\"360p\"",
      "360p/index.m3u8",
      "#EXT-X-STREAM-INF:BANDWIDTH=2930000,RESOLUTION=1280x720,NAME=\"720p\"",
      "720p/index.m3u8",
    ].join("\n");

    const rewritten = rewriteMasterPlaylist(master, "video-1").split("\n");

    expect(rewritten[1]).toBe("#EXT-X-VERSION:3");
    expect(rewritten[3]).toBe("/api/videos/video-1/stream/hls/360p/index.m3u8");
    expect(rewritten[5]).toBe("/api/videos/video-1/stream/hls/720p/index.m3u8");
  });

  it("never keeps an external URL or traversal path from a master playlist", () => {
    const master = ["#EXTM3U", "https://evil.example/x.m3u8", "../evil/index.m3u8", "bad name/index.m3u8"].join("\n");
    const rewritten = rewriteMasterPlaylist(master, "id");

    expect(rewritten).not.toContain("evil.example");
    expect(rewritten).not.toContain("https://");
    expect(rewritten).not.toContain("..");
    expect(rewritten).not.toContain("bad name");
  });

  it("points segments in a media playlist at the API segment route", () => {
    const media = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:6",
      "#EXTINF:6.0,",
      "seg_00000.ts",
      "#EXTINF:6.0,",
      "seg_00001.ts",
      "#EXT-X-ENDLIST",
    ].join("\n");

    const rewritten = rewriteMediaPlaylist(media, "abc", "360p").split("\n");

    expect(rewritten[3]).toBe("/api/videos/abc/stream/hls/360p/seg_00000.ts");
    expect(rewritten[5]).toBe("/api/videos/abc/stream/hls/360p/seg_00001.ts");
    expect(rewritten[0]).toBe("#EXTM3U");
  });

  it("drops segments that are not plain .ts/.m4s names", () => {
    const media = ["#EXTM3U", "https://evil.example/seg.ts", "../../etc/passwd", "notes.txt", "seg_00000.ts"].join("\n");
    const rewritten = rewriteMediaPlaylist(media, "abc", "360p");

    expect(rewritten).not.toContain("evil.example");
    expect(rewritten).not.toContain("passwd");
    expect(rewritten).not.toContain("notes.txt");
    expect(rewritten).toContain("/api/videos/abc/stream/hls/360p/seg_00000.ts");
  });

  it("rejects unsafe rendition names when rewriting a media playlist", () => {
    expect(() => rewriteMediaPlaylist("#EXTM3U", "abc", "../x")).toThrow();
  });

  it("validates rendition and segment names", () => {
    expect(isSafeRendition("360p")).toBe(true);
    expect(isSafeRendition("../360p")).toBe(false);
    expect(isSafeRendition("")).toBe(false);
    expect(isSafeSegmentName("chunk-stream0-00001.m4s")).toBe(true);
    expect(isSafeSegmentName("a..b.ts")).toBe(false);
    expect(isSafeSegmentName("seg/1.ts")).toBe(false);
    expect(isSafeSegmentName("..")).toBe(false);
  });
});