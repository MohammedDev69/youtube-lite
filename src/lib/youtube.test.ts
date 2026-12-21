import { describe, expect, it } from "vitest";
import { buildYouTubeEmbedUrl, parseStartSeconds, parseYouTubeUrl } from "./youtube";

const ID = "dQw4w9WgXcQ";

describe("parseYouTubeUrl", () => {
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://youtube.com/watch?v=${ID}&list=PL123&index=2`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://m.youtube.com/watch?v=${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://music.youtube.com/watch?v=${ID}&feature=share`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://youtu.be/${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://youtu.be/${ID}?si=abc`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://www.youtube.com/shorts/${ID}?feature=share`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://www.youtube.com/live/${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://www.youtube.com/embed/${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://www.youtube.com/v/${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://www.youtube-nocookie.com/embed/${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`https://www.youtube.com/watch/?v=${ID}`, `https://www.youtube.com/watch?v=${ID}`],
    [`http://www.youtube.com/watch?v=${ID}`, `https://www.youtube.com/watch?v=${ID}`],
  ])("accepts %s", (input, canonicalUrl) => {
    const result = parseYouTubeUrl(input);
    expect(result).toEqual({ ok: true, target: { videoId: ID, startSeconds: null }, canonicalUrl });
  });

  it("accepts links pasted without a scheme", () => {
    expect(parseYouTubeUrl(`youtu.be/${ID}`)).toMatchObject({ ok: true, target: { videoId: ID } });
    expect(parseYouTubeUrl(`www.youtube.com/watch?v=${ID}`)).toMatchObject({ ok: true, target: { videoId: ID } });
    expect(parseYouTubeUrl(`  https://youtu.be/${ID}  `)).toMatchObject({ ok: true, target: { videoId: ID } });
  });

  it("keeps the start time in the canonical URL and target", () => {
    expect(parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}&t=1m30s`)).toEqual({
      ok: true,
      target: { videoId: ID, startSeconds: 90 },
      canonicalUrl: `https://www.youtube.com/watch?v=${ID}&t=90s`,
    });
    expect(parseYouTubeUrl(`https://youtu.be/${ID}?t=42`)).toMatchObject({
      ok: true,
      target: { videoId: ID, startSeconds: 42 },
    });
    expect(parseYouTubeUrl(`https://www.youtube.com/embed/${ID}?start=15`)).toMatchObject({
      ok: true,
      target: { videoId: ID, startSeconds: 15 },
    });
  });

  it.each([
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/",
    "https://www.youtube.com/@somechannel",
    "https://www.youtube.com/watch",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/watch?v=abcdefghijk!",
    `https://youtu.be/${ID}/extra`,
    `https://www.youtube.com:8443/watch?v=${ID}`,
    `https://user:pass@www.youtube.com/watch?v=${ID}`,
    `ftp://www.youtube.com/watch?v=${ID}`,
  ])("rejects YouTube pages that are not a single video: %s", (input) => {
    expect(parseYouTubeUrl(input)).toEqual({ ok: false, reason: "invalid-youtube" });
  });

  it.each([
    "https://example.com/video.mp4",
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "",
    "   ",
    `https://www.youtube.com/watch?v=${ID} extra`,
    `https://www.youtube.com/watch?v=${ID}${"&x=" + "a".repeat(2100)}`,
  ])("leaves non-YouTube or malformed input to the direct-media validator: %s", (input) => {
    expect(parseYouTubeUrl(input)).toEqual({ ok: false, reason: "not-youtube" });
  });
});

describe("parseStartSeconds", () => {
  it.each([
    ["90", 90],
    ["90s", 90],
    ["1m30s", 90],
    ["1h2m3s", 3723],
    ["2m", 120],
    ["1H", 3600],
  ])("parses %s", (input, expected) => {
    expect(parseStartSeconds(input)).toBe(expected);
  });

  it.each([null, "", "0", "0s", "-5", "abc", "1m30", "999999999999999999999h"])("ignores invalid value %s", (input) => {
    expect(parseStartSeconds(input)).toBeNull();
  });
});

describe("buildYouTubeEmbedUrl", () => {
  it("builds the privacy-enhanced embed URL with playback parameters", () => {
    expect(buildYouTubeEmbedUrl(ID)).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0",
    );
  });

  it("includes a start offset only when positive", () => {
    expect(buildYouTubeEmbedUrl(ID, 90)).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0&start=90",
    );
    expect(buildYouTubeEmbedUrl(ID, 0)).toBe(buildYouTubeEmbedUrl(ID));
  });
});
