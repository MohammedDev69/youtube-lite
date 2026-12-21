import { describe, expect, it } from "vitest";
import { classifyMediaInput, describeMediaInput } from "./media-input";

const HOSTS = ["media.example.com", "*.cdn.example.com", "test-streams.mux.dev"];
const ID = "aqz-KE-bpKQ";

describe("classifyMediaInput", () => {
  it.each(["", "   "])("treats %j as empty", (input) => {
    expect(classifyMediaInput(input, HOSTS)).toEqual({ kind: "empty" });
    expect(describeMediaInput({ kind: "empty" })).toBeNull();
  });

  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `youtu.be/${ID}?t=30`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}`,
  ])("classifies %s as a YouTube video", (input) => {
    const result = classifyMediaInput(input, HOSTS);
    expect(result).toMatchObject({ kind: "youtube", target: { videoId: ID } });
    expect(describeMediaInput(result)).toBe("YouTube — metadata only");
  });

  it("classifies YouTube pages that are not a single video as unsupported YouTube links", () => {
    const result = classifyMediaInput("https://www.youtube.com/playlist?list=PL123", HOSTS);
    expect(result).toEqual({ kind: "unsupported", code: "YOUTUBE_LINK_UNSUPPORTED" });
    expect(describeMediaInput(result)).toBe("Not a YouTube video");
  });

  it("classifies YouTube links before the direct-media allowlist", () => {
    // youtube.com is not in HOSTS, yet the link is recognized as YouTube.
    expect(classifyMediaInput(`https://www.youtube.com/watch?v=${ID}`, []).kind).toBe("youtube");
  });

  it.each([
    ["https://media.example.com/clip.mp4", "mp4", "Direct MP4"],
    ["https://media.example.com/clip.webm", "webm", "Direct WebM"],
    ["https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8", "hls", "HLS playlist"],
    ["https://video.cdn.example.com/asset?id=7", null, "Direct media link"],
  ])("classifies allowed direct link %s as %s", (input, format, label) => {
    const result = classifyMediaInput(input, HOSTS);
    expect(result).toMatchObject({ kind: "direct", format });
    expect(describeMediaInput(result)).toBe(label);
  });

  it("returns canonical direct URL and hostname", () => {
    const result = classifyMediaInput("https://MEDIA.example.com/clip.mp4#frag", HOSTS);
    expect(result).toEqual({
      kind: "direct",
      format: "mp4",
      canonicalUrl: "https://media.example.com/clip.mp4",
      hostname: "media.example.com",
    });
  });

  it.each([
    ["https://example.com/clip.mp4", "HOST_NOT_ALLOWED", "Host not allowed"],
    ["https://media.example.com/clip.mkv", "UNSUPPORTED_FORMAT", "Unsupported link"],
    ["http://media.example.com/clip.mp4", "UNSUPPORTED_PROTOCOL", "HTTPS only"],
    ["javascript:alert(1)", "UNSUPPORTED_PROTOCOL", "HTTPS only"],
    ["https://127.0.0.1/clip.mp4", "UNSAFE_TARGET", "Unsupported link"],
    ["not a url", "INVALID_URL", "Unsupported link"],
  ])("classifies %s as unsupported (%s)", (input, code, label) => {
    const result = classifyMediaInput(input, HOSTS);
    expect(result).toEqual({ kind: "unsupported", code });
    expect(describeMediaInput(result)).toBe(label);
  });
});
