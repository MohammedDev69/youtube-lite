import { describe, expect, it, vi } from "vitest";
import { inspectMediaUrl, type InspectOptions } from "./inspect";

const ALLOWED = ["media.example.com", "*.cdn.example.com"];
const PUBLIC_LOOKUP = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);

type Responder = (url: string, init: RequestInit, callIndex: number) => Response | Promise<Response>;

interface FetchCall {
  url: string;
  init: RequestInit;
  headers: Headers;
}

function setupFetch(responder: Responder) {
  const calls: FetchCall[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call: FetchCall = { url: String(input), init, headers: new Headers(init.headers) };
    calls.push(call);
    return responder(call.url, init, calls.length - 1);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function response(status: number, headers: Record<string, string> = {}, body: BodyInit | null = null): Response {
  return new Response(body, { status, headers });
}

function cancellingResponse(status: number, headers: Record<string, string>, onCancel: () => void): Response {
  return {
    status,
    headers: new Headers(headers),
    body: { cancel: async () => onCancel() },
  } as unknown as Response;
}

function inspect(input: string, overrides: Partial<InspectOptions> = {}) {
  return inspectMediaUrl(input, {
    allowedHosts: ALLOWED,
    lookup: PUBLIC_LOOKUP,
    ...overrides,
  });
}

describe("inspectMediaUrl — progressive media", () => {
  it("returns validated metadata for an MP4 without reading the body", async () => {
    const { fetchImpl, calls } = setupFetch(() =>
      response(200, {
        "content-type": "video/mp4",
        "content-length": "1128375",
        "accept-ranges": "bytes",
      }),
    );

    const result = await inspect("https://media.example.com/flower.mp4?token=abc#frag", { fetchImpl });

    expect(result).toEqual({
      ok: true,
      metadata: {
        requestedUrl: "https://media.example.com/flower.mp4?token=abc",
        url: "https://media.example.com/flower.mp4?token=abc",
        host: "media.example.com",
        format: "mp4",
        mimeType: "video/mp4",
        sizeBytes: 1128375,
        acceptsRanges: true,
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method).toBe("HEAD");
    expect(calls[0].init.redirect).toBe("manual");
    expect(calls[0].init.cache).toBe("no-store");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0].headers.get("accept")).toContain("application/vnd.apple.mpegurl");
    expect(PUBLIC_LOOKUP).toHaveBeenCalledWith("media.example.com");
  });

  it("detects WebM and reports unknown range support when Accept-Ranges is absent", async () => {
    const { fetchImpl } = setupFetch(() => response(200, { "content-type": "video/webm; codecs=vp9" }));
    const result = await inspect("https://media.example.com/flower.webm", { fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.metadata.format).toBe("webm");
      expect(result.metadata.mimeType).toBe("video/webm");
      expect(result.metadata.sizeBytes).toBeNull();
      expect(result.metadata.acceptsRanges).toBeNull();
    }
  });

  it("trusts the MIME type when an extensionless CDN URL returns MP4", async () => {
    const { fetchImpl } = setupFetch(() => response(200, { "content-type": "video/mp4", "accept-ranges": "bytes" }));
    const result = await inspect("https://media.example.com/deliver/abc123", { fetchImpl });
    expect(result.ok && result.metadata.format).toBe("mp4");
  });

  it("rejects HTML and unrecognized MIME types", async () => {
    for (const contentType of ["text/html; charset=utf-8", "application/octet-stream", "application/json"]) {
      const { fetchImpl } = setupFetch(() => response(200, { "content-type": contentType }));
      expect(await inspect("https://media.example.com/deliver/abc", { fetchImpl }), contentType).toEqual({
        ok: false,
        code: "UNSUPPORTED_FORMAT",
      });
    }
  });

  it("rejects responses with no Content-Type", async () => {
    const { fetchImpl } = setupFetch(() => response(200, {}));
    expect(await inspect("https://media.example.com/clip.mp4", { fetchImpl })).toEqual({
      ok: false,
      code: "UNSUPPORTED_FORMAT",
    });
  });
});

describe("inspectMediaUrl — HLS manifests", () => {
  it("accepts the audio/mpegurl MIME type used by many HLS origins and ignores manifest byte size", async () => {
    const { fetchImpl } = setupFetch(() =>
      response(200, { "content-type": "audio/mpegurl", "content-length": "752", "accept-ranges": "bytes" }),
    );
    const result = await inspect("https://stream.cdn.example.com/x36xhzz/x36xhzz.m3u8", { fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.metadata.format).toBe("hls");
      expect(result.metadata.sizeBytes).toBeNull();
      expect(result.metadata.acceptsRanges).toBeNull();
      expect(result.metadata.host).toBe("stream.cdn.example.com");
    }
  });

  it("accepts application/x-mpegURL case-insensitively", async () => {
    const { fetchImpl } = setupFetch(() => response(200, { "content-type": "application/x-mpegURL" }));
    const result = await inspect("https://media.example.com/stream", { fetchImpl });
    expect(result.ok && result.metadata.format).toBe("hls");
  });
});

describe("inspectMediaUrl — HEAD fallback", () => {
  it("probes with a one-byte ranged GET when HEAD returns 405, then cancels the body", async () => {
    let cancelled = 0;
    const { fetchImpl, calls } = setupFetch((_url, _init, index) => {
      if (index === 0) return response(405, { allow: "GET" });
      return cancellingResponse(
        206,
        { "content-type": "video/mp4", "content-length": "1", "content-range": "bytes 0-0/99999" },
        () => {
          cancelled += 1;
        },
      );
    });

    const result = await inspect("https://media.example.com/clip.mp4", { fetchImpl });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.metadata.acceptsRanges).toBe(true);
      expect(result.metadata.format).toBe("mp4");
    }
    expect(calls).toHaveLength(2);
    expect(calls[1].init.method).toBe("GET");
    expect(calls[1].headers.get("range")).toBe("bytes=0-0");
    expect(cancelled).toBe(1);
  });

  it("reports no range support when the probe returns 200 and still cancels the body", async () => {
    let cancelled = 0;
    const { fetchImpl } = setupFetch((_url, _init, index) => {
      if (index === 0) return response(501);
      return cancellingResponse(
        200,
        { "content-type": "video/webm", "content-length": "999999999" },
        () => {
          cancelled += 1;
        },
      );
    });

    const result = await inspect("https://media.example.com/clip.webm", { fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.metadata.acceptsRanges).toBe(false);
    expect(cancelled).toBe(1);
  });
});

describe("inspectMediaUrl — network errors, expiry, and limits", () => {
  it.each([
    [401, "LINK_EXPIRED"],
    [403, "LINK_EXPIRED"],
    [410, "LINK_EXPIRED"],
    [404, "MEDIA_NOT_FOUND"],
    [429, "MEDIA_UNAVAILABLE"],
    [500, "MEDIA_UNAVAILABLE"],
    [503, "MEDIA_UNAVAILABLE"],
    [504, "UPSTREAM_TIMEOUT"],
  ])("maps upstream HTTP %i to %s", async (status, code) => {
    const { fetchImpl } = setupFetch(() => response(status));
    expect(await inspect("https://media.example.com/clip.mp4", { fetchImpl })).toEqual({ ok: false, code });
  });

  it("does not resolve or fetch hosts outside the allowlist", async () => {
    const lookup = vi.fn(PUBLIC_LOOKUP);
    const { fetchImpl, calls } = setupFetch(() => response(200, { "content-type": "video/mp4" }));
    expect(await inspect("https://evil.example.net/clip.mp4", { fetchImpl, lookup })).toEqual({
      ok: false,
      code: "HOST_NOT_ALLOWED",
    });
    expect(calls).toHaveLength(0);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("rejects invalid URLs before DNS or network activity", async () => {
    const lookup = vi.fn(PUBLIC_LOOKUP);
    const { fetchImpl, calls } = setupFetch(() => response(200, { "content-type": "video/mp4" }));

    for (const [input, code] of [
      ["javascript:alert(1)", "UNSUPPORTED_PROTOCOL"],
      ["http://media.example.com/clip.mp4", "UNSUPPORTED_PROTOCOL"],
      ["https://user:pass@media.example.com/clip.mp4", "UNSAFE_TARGET"],
      ["https://media.example.com:8443/clip.mp4", "UNSAFE_TARGET"],
      ["https://127.0.0.1/clip.mp4", "UNSAFE_TARGET"],
      ["https://media.example.com/movie.mkv", "UNSUPPORTED_FORMAT"],
      ["not a url", "INVALID_URL"],
    ] as const) {
      expect(await inspect(input, { fetchImpl, lookup }), input).toEqual({ ok: false, code });
    }
    expect(calls).toHaveLength(0);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("blocks hostnames that resolve to private or loopback addresses", async () => {
    const lookup = vi.fn(async () => [{ address: "127.0.0.1", family: 4 }]);
    const { fetchImpl, calls } = setupFetch(() => response(200, { "content-type": "video/mp4" }));
    expect(await inspect("https://media.example.com/clip.mp4", { fetchImpl, lookup })).toEqual({
      ok: false,
      code: "UNSAFE_TARGET",
    });
    expect(calls).toHaveLength(0);
  });

  it("reports DNS failures as unreachable", async () => {
    const lookup = vi.fn(async () => {
      throw new Error("ENOTFOUND");
    });
    const { fetchImpl, calls } = setupFetch(() => response(200, { "content-type": "video/mp4" }));
    expect(await inspect("https://media.example.com/clip.mp4", { fetchImpl, lookup })).toEqual({
      ok: false,
      code: "UPSTREAM_UNREACHABLE",
    });
    expect(calls).toHaveLength(0);
  });

  it("maps thrown fetch errors to unreachable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await inspect("https://media.example.com/clip.mp4", { fetchImpl })).toEqual({
      ok: false,
      code: "UPSTREAM_UNREACHABLE",
    });
  });

  it("aborts slow metadata checks and reports a timeout", async () => {
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      })) as typeof fetch;

    expect(await inspect("https://media.example.com/slow.mp4", { fetchImpl, timeoutMs: 20 })).toEqual({
      ok: false,
      code: "UPSTREAM_TIMEOUT",
    });
  });
});

describe("inspectMediaUrl — redirects", () => {
  it("follows redirects on allowlisted public hosts and returns the final URL", async () => {
    const lookup = vi.fn(PUBLIC_LOOKUP);
    const { fetchImpl, calls } = setupFetch((_url, _init, index) => {
      if (index === 0) return response(302, { location: "https://edge.cdn.example.com/final.mp4?sig=1" });
      return response(200, { "content-type": "video/mp4", "accept-ranges": "bytes" });
    });

    const result = await inspect("https://media.example.com/start", { fetchImpl, lookup });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.metadata.url).toBe("https://edge.cdn.example.com/final.mp4?sig=1");
      expect(result.metadata.host).toBe("edge.cdn.example.com");
      expect(result.metadata.requestedUrl).toBe("https://media.example.com/start");
    }
    expect(calls.map((call) => call.url)).toEqual([
      "https://media.example.com/start",
      "https://edge.cdn.example.com/final.mp4?sig=1",
    ]);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("supports relative redirect locations", async () => {
    const { fetchImpl } = setupFetch((_url, _init, index) => {
      if (index === 0) return response(307, { location: "/media/final.webm" });
      return response(200, { "content-type": "video/webm" });
    });
    const result = await inspect("https://media.example.com/start", { fetchImpl });
    expect(result.ok && result.metadata.url).toBe("https://media.example.com/media/final.webm");
  });

  it("refuses redirects to hosts outside the allowlist without fetching them", async () => {
    const { fetchImpl, calls } = setupFetch(() => response(302, { location: "https://evil.example.net/clip.mp4" }));
    expect(await inspect("https://media.example.com/start.mp4", { fetchImpl })).toEqual({
      ok: false,
      code: "HOST_NOT_ALLOWED",
    });
    expect(calls).toHaveLength(1);
  });

  it("refuses protocol downgrades on redirect", async () => {
    const { fetchImpl, calls } = setupFetch(() => response(302, { location: "http://media.example.com/clip.mp4" }));
    expect(await inspect("https://media.example.com/start.mp4", { fetchImpl })).toEqual({
      ok: false,
      code: "UNSUPPORTED_PROTOCOL",
    });
    expect(calls).toHaveLength(1);
  });

  it("refuses redirects to IP literals and to allowlisted hosts resolving privately", async () => {
    const literal = setupFetch(() => response(302, { location: "https://127.0.0.1/clip.mp4" }));
    expect(await inspect("https://media.example.com/start.mp4", { fetchImpl: literal.fetchImpl })).toEqual({
      ok: false,
      code: "UNSAFE_TARGET",
    });
    expect(literal.calls).toHaveLength(1);

    const lookup = vi
      .fn()
      .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
      .mockResolvedValueOnce([{ address: "10.0.0.8", family: 4 }]);
    const privateRedirect = setupFetch(() => response(302, { location: "https://edge.cdn.example.com/clip.mp4" }));
    expect(
      await inspect("https://media.example.com/start.mp4", { fetchImpl: privateRedirect.fetchImpl, lookup }),
    ).toEqual({ ok: false, code: "UNSAFE_TARGET" });
    expect(privateRedirect.calls).toHaveLength(1);
  });

  it("stops after the redirect limit", async () => {
    const { fetchImpl, calls } = setupFetch((_url, _init, index) =>
      response(302, { location: `https://media.example.com/hop-${index}.mp4` }),
    );
    expect(await inspect("https://media.example.com/start.mp4", { fetchImpl, maxRedirects: 2 })).toEqual({
      ok: false,
      code: "UPSTREAM_UNREACHABLE",
    });
    expect(calls).toHaveLength(3);
  });

  it("treats a redirect without a Location header as unavailable", async () => {
    const { fetchImpl } = setupFetch(() => response(301));
    expect(await inspect("https://media.example.com/start.mp4", { fetchImpl })).toEqual({
      ok: false,
      code: "MEDIA_UNAVAILABLE",
    });
  });
});
