import { describe, expect, it } from "vitest";
import { isHostAllowed, normalizeAllowedHostPattern, validateMediaUrl } from "./url-validation";

const ALLOWED = ["media.example.com", "*.cdn.example.com", "interactive-examples.mdn.mozilla.net"];

describe("validateMediaUrl", () => {
  it("accepts supported HTTPS media URLs on allowlisted hosts", () => {
    const mp4 = validateMediaUrl("https://media.example.com/videos/clip.mp4?token=abc", ALLOWED);
    expect(mp4.ok).toBe(true);
    if (mp4.ok) {
      expect(mp4.formatHint).toBe("mp4");
      expect(mp4.hostname).toBe("media.example.com");
      expect(mp4.canonicalUrl).toBe("https://media.example.com/videos/clip.mp4?token=abc");
    }

    const webm = validateMediaUrl("https://MEDIA.EXAMPLE.COM/clip.WEBM", ALLOWED);
    expect(webm.ok && webm.formatHint).toBe("webm");

    const hls = validateMediaUrl("https://stream.cdn.example.com/master.m3u8#fragment", ALLOWED);
    expect(hls.ok).toBe(true);
    if (hls.ok) {
      expect(hls.formatHint).toBe("hls");
      expect(hls.canonicalUrl).toBe("https://stream.cdn.example.com/master.m3u8");
    }
  });

  it("accepts an explicit :443 port and strips trailing host dots", () => {
    const result = validateMediaUrl("https://media.example.com.:443/clip.mp4", ALLOWED);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.canonicalUrl).toBe("https://media.example.com/clip.mp4");
  });

  it("allows extensionless URLs so the server MIME type can decide the format", () => {
    const result = validateMediaUrl("https://media.example.com/play/12345?key=abc", ALLOWED);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.formatHint).toBeNull();
  });

  it("rejects empty, oversized, malformed, and whitespace-containing input", () => {
    expect(validateMediaUrl("", ALLOWED)).toEqual({ ok: false, code: "EMPTY_URL" });
    expect(validateMediaUrl("   ", ALLOWED)).toEqual({ ok: false, code: "EMPTY_URL" });
    expect(validateMediaUrl("not a url", ALLOWED)).toEqual({ ok: false, code: "INVALID_URL" });
    expect(validateMediaUrl("//media.example.com/clip.mp4", ALLOWED)).toEqual({ ok: false, code: "INVALID_URL" });
    expect(validateMediaUrl("https://media.example.com/cl ip.mp4", ALLOWED)).toEqual({ ok: false, code: "INVALID_URL" });
    expect(validateMediaUrl(`https://media.example.com/${"a".repeat(2100)}.mp4`, ALLOWED)).toEqual({
      ok: false,
      code: "INVALID_URL",
    });
  });

  it("rejects non-HTTPS and dangerous URL schemes", () => {
    for (const input of [
      "http://media.example.com/clip.mp4",
      "ftp://media.example.com/clip.mp4",
      "file:///etc/passwd",
      "data:video/mp4;base64,AAAA",
      "blob:https://media.example.com/123",
      "javascript:alert(1)",
      "vbscript:msgbox(1)",
    ]) {
      expect(validateMediaUrl(input, ALLOWED), input).toEqual({ ok: false, code: "UNSUPPORTED_PROTOCOL" });
    }
  });

  it("rejects embedded credentials and non-standard ports", () => {
    expect(validateMediaUrl("https://user:pass@media.example.com/clip.mp4", ALLOWED)).toEqual({
      ok: false,
      code: "UNSAFE_TARGET",
    });
    expect(validateMediaUrl("https://user@media.example.com/clip.mp4", ALLOWED)).toEqual({
      ok: false,
      code: "UNSAFE_TARGET",
    });
    expect(validateMediaUrl("https://media.example.com:8443/clip.mp4", ALLOWED)).toEqual({
      ok: false,
      code: "UNSAFE_TARGET",
    });
  });

  it("rejects IP literals and local hostnames even if they appear in the allowlist", () => {
    const loose = ["127.0.0.1", "localhost", "foo.local", "[::1]"];
    expect(validateMediaUrl("https://127.0.0.1/clip.mp4", loose)).toEqual({ ok: false, code: "UNSAFE_TARGET" });
    expect(validateMediaUrl("https://localhost/clip.mp4", loose)).toEqual({ ok: false, code: "UNSAFE_TARGET" });
    expect(validateMediaUrl("https://foo.local/clip.mp4", loose)).toEqual({ ok: false, code: "INVALID_URL" });
    expect(validateMediaUrl("https://[::1]/clip.mp4", loose)).toEqual({ ok: false, code: "UNSAFE_TARGET" });
    expect(validateMediaUrl("https://2130706433/clip.mp4", loose)).toEqual({ ok: false, code: "UNSAFE_TARGET" });
  });

  it("rejects hosts outside the allowlist, including suffix lookalikes", () => {
    expect(validateMediaUrl("https://evil.com/clip.mp4", ALLOWED)).toEqual({ ok: false, code: "HOST_NOT_ALLOWED" });
    expect(validateMediaUrl("https://media.example.com.evil.com/clip.mp4", ALLOWED)).toEqual({
      ok: false,
      code: "HOST_NOT_ALLOWED",
    });
    expect(validateMediaUrl("https://example.com/clip.mp4", ALLOWED)).toEqual({ ok: false, code: "HOST_NOT_ALLOWED" });
    expect(validateMediaUrl("https://notexample.com/clip.mp4", ["example.com"])).toEqual({
      ok: false,
      code: "HOST_NOT_ALLOWED",
    });
    expect(validateMediaUrl("https://cdn.example.com/clip.mp4", ["example.com"])).toEqual({
      ok: false,
      code: "HOST_NOT_ALLOWED",
    });
    expect(validateMediaUrl("https://media.example.com/clip.mp4", [])).toEqual({ ok: false, code: "HOST_NOT_ALLOWED" });
  });

  it("rejects known unsupported media and document extensions", () => {
    for (const path of ["movie.mkv", "movie.avi", "movie.mov", "audio.mp3", "page.html", "archive.zip"]) {
      expect(validateMediaUrl(`https://media.example.com/${path}`, ALLOWED), path).toEqual({
        ok: false,
        code: "UNSUPPORTED_FORMAT",
      });
    }
  });

  it("reports allowlist failures before format failures", () => {
    expect(validateMediaUrl("https://evil.com/page.html", ALLOWED)).toEqual({ ok: false, code: "HOST_NOT_ALLOWED" });
  });
});

describe("allowlist pattern matching", () => {
  it("matches exact hosts case-insensitively and ignores trailing dots", () => {
    expect(isHostAllowed("MEDIA.EXAMPLE.COM", ALLOWED)).toBe(true);
    expect(isHostAllowed("media.example.com.", ALLOWED)).toBe(true);
    expect(isHostAllowed("media.example.com.evil.net", ALLOWED)).toBe(false);
  });

  it("wildcards match subdomains only, never the root or lookalike suffixes", () => {
    expect(isHostAllowed("a.cdn.example.com", ALLOWED)).toBe(true);
    expect(isHostAllowed("a.b.cdn.example.com", ALLOWED)).toBe(true);
    expect(isHostAllowed("cdn.example.com", ALLOWED)).toBe(false);
    expect(isHostAllowed("evilcdn.example.com", ALLOWED)).toBe(false);
    expect(isHostAllowed("a.cdn.example.com.evil.com", ALLOWED)).toBe(false);
  });

  it("normalizes valid patterns and rejects malformed entries", () => {
    expect(normalizeAllowedHostPattern("  *.CDN.Example.com. ")).toBe("*.cdn.example.com");
    expect(normalizeAllowedHostPattern("media.example.com")).toBe("media.example.com");
    for (const bad of [
      "",
      "*",
      "*.*.example.com",
      "example.*",
      "https://example.com",
      "example.com/path",
      "example.com:443",
      "localhost",
      "127.0.0.1",
      "foo.local",
      "singlelabel",
      "-bad.example.com",
      "bad-.example.com",
      "example.123",
      "a..b.com",
    ]) {
      expect(normalizeAllowedHostPattern(bad), bad).toBeNull();
    }
  });
});
