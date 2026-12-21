import { describe, expect, it, vi } from "vitest";
import type { InspectResult, MediaMetadata } from "../inspect";
import { errorCodeFromPayload } from "../media-errors";
import { FixedWindowRateLimiter } from "../rate-limit";
import { createInspectHandler, MAX_REQUEST_BYTES } from "./inspect-handler";

const METADATA: MediaMetadata = {
  requestedUrl: "https://media.example.com/clip.mp4",
  url: "https://media.example.com/clip.mp4",
  host: "media.example.com",
  format: "mp4",
  mimeType: "video/mp4",
  sizeBytes: 1234,
  acceptsRanges: true,
};

function makeRequest(body: string, headers: Record<string, string> = { "content-type": "application/json" }, method = "POST") {
  return new Request("http://localhost/api/media/inspect", { method, headers, body: method === "GET" ? undefined : body });
}

function makeHandler(result: InspectResult | (() => Promise<InspectResult>) = { ok: true, metadata: METADATA }, limit = 10) {
  const inspect = vi.fn(typeof result === "function" ? result : async () => result);
  const rateLimiter = new FixedWindowRateLimiter(limit, 60_000);
  let now = 1_000;
  const handler = createInspectHandler({ inspect, rateLimiter, now: () => now });
  return {
    handler,
    inspect,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function readJson(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

describe("createInspectHandler", () => {
  it("returns metadata with no-store headers for a valid request", async () => {
    const { handler, inspect } = makeHandler();
    const response = await handler(
      makeRequest(JSON.stringify({ url: "https://media.example.com/clip.mp4" }), {
        "content-type": "application/json; charset=utf-8",
        "content-length": "47",
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await readJson(response)).toEqual({ ok: true, metadata: METADATA });
    expect(inspect).toHaveBeenCalledWith("https://media.example.com/clip.mp4");
  });

  it("rejects non-POST methods with 405 and Allow: POST", async () => {
    const { handler, inspect } = makeHandler();
    const response = await handler(makeRequest("", {}, "GET"));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect((await readJson(response)).ok).toBe(false);
    expect(inspect).not.toHaveBeenCalled();
  });

  it("requires application/json", async () => {
    const { handler, inspect } = makeHandler();
    const response = await handler(
      makeRequest(JSON.stringify({ url: "https://media.example.com/clip.mp4" }), { "content-type": "text/plain" }),
    );
    expect(response.status).toBe(415);
    expect(errorCodeFromPayload(await readJson(response))).toBe("INVALID_REQUEST");
    expect(inspect).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies by declared length and by actual bytes", async () => {
    const { handler, inspect } = makeHandler();
    const declared = await handler(
      makeRequest(JSON.stringify({ url: "https://media.example.com/clip.mp4" }), {
        "content-type": "application/json",
        "content-length": String(MAX_REQUEST_BYTES + 1),
      }),
    );
    expect(declared.status).toBe(413);

    const oversized = JSON.stringify({ url: "https://media.example.com/" + "a".repeat(MAX_REQUEST_BYTES) });
    const actual = await handler(makeRequest(oversized));
    expect(actual.status).toBe(413);
    expect(inspect).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON and payloads without a string url", async () => {
    const { handler, inspect } = makeHandler();
    for (const body of ["{not json", "[]", "null", "{}", '{"url":123}', '"https://media.example.com/clip.mp4"']) {
      const response = await handler(makeRequest(body));
      expect(response.status, body).toBe(400);
      expect(errorCodeFromPayload(await readJson(response))).toBe("INVALID_REQUEST");
    }
    expect(inspect).not.toHaveBeenCalled();
  });

  it.each([
    ["INVALID_URL", 400],
    ["UNSUPPORTED_PROTOCOL", 400],
    ["UNSAFE_TARGET", 400],
    ["HOST_NOT_ALLOWED", 403],
    ["UNSUPPORTED_FORMAT", 415],
    ["MEDIA_NOT_FOUND", 404],
    ["LINK_EXPIRED", 410],
    ["MEDIA_UNAVAILABLE", 502],
    ["UPSTREAM_UNREACHABLE", 502],
    ["UPSTREAM_TIMEOUT", 504],
  ] as const)("maps inspector failure %s to HTTP %i", async (code, status) => {
    const { handler } = makeHandler({ ok: false, code });
    const response = await handler(makeRequest(JSON.stringify({ url: "https://media.example.com/clip.mp4" })));
    expect(response.status).toBe(status);
    const body = await readJson(response);
    expect(body.ok).toBe(false);
    expect(errorCodeFromPayload(body)).toBe(code);
    expect((body.error as { message: string }).message.length).toBeGreaterThan(10);
  });

  it("hides unexpected inspector exceptions behind INTERNAL_ERROR", async () => {
    const { handler } = makeHandler(async () => {
      throw new Error("socket 10.0.0.5 refused");
    });
    const response = await handler(makeRequest(JSON.stringify({ url: "https://media.example.com/clip.mp4" })));
    expect(response.status).toBe(500);
    const text = JSON.stringify(await readJson(response));
    expect(text).toContain("INTERNAL_ERROR");
    expect(text).not.toContain("10.0.0.5");
  });

  it("rate limits per forwarded client and recovers after the window", async () => {
    const { handler, inspect, advance } = makeHandler({ ok: true, metadata: METADATA }, 1);
    const request = (ip: string) =>
      handler(
        makeRequest(JSON.stringify({ url: "https://media.example.com/clip.mp4" }), {
          "content-type": "application/json",
          "x-forwarded-for": `${ip}, 10.0.0.1`,
        }),
      );

    expect((await request("203.0.113.7")).status).toBe(200);
    const limited = await request("203.0.113.7");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(errorCodeFromPayload(await readJson(limited))).toBe("RATE_LIMITED");
    expect((await request("203.0.113.8")).status).toBe(200);
    expect(inspect).toHaveBeenCalledTimes(2);

    advance(60_000);
    expect((await request("203.0.113.7")).status).toBe(200);
  });
});

describe("errorCodeFromPayload", () => {
  it("falls back to INTERNAL_ERROR for unknown shapes", () => {
    expect(errorCodeFromPayload(null)).toBe("INTERNAL_ERROR");
    expect(errorCodeFromPayload({ error: { code: "NOT_A_CODE" } })).toBe("INTERNAL_ERROR");
    expect(errorCodeFromPayload({ error: { code: "LINK_EXPIRED" } })).toBe("LINK_EXPIRED");
  });
});
