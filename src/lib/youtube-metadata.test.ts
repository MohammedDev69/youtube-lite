import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchYouTubeMetadata } from "./youtube-metadata";

const ID = "aqz-KE-bpKQ";

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}): Response {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  } as unknown as Response;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fetchYouTubeMetadata", () => {
  it("requests the official oEmbed endpoint and returns trimmed title and channel", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse({ title: "  Big Buck Bunny  ", author_name: " Blender " }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchYouTubeMetadata(ID)).resolves.toEqual({
      title: "Big Buck Bunny",
      authorName: "Blender",
      thumbnailUrl: null,
    });

    const requested = String(fetchMock.mock.calls[0][0]);
    expect(requested).toBe(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ID}`)}&format=json`,
    );
    const init = fetchMock.mock.calls[0][1];
    expect(init?.headers).toEqual({ Accept: "application/json" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns null when oEmbed responds with an error status (private, removed, or unknown video)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, { ok: false, status: 404 })));
    await expect(fetchYouTubeMetadata(ID)).resolves.toBeNull();
  });

  it("returns null when the network request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(fetchYouTubeMetadata(ID)).resolves.toBeNull();
  });

  it("returns null for malformed payloads or a missing title", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ author_name: "Blender" })));
    await expect(fetchYouTubeMetadata(ID)).resolves.toBeNull();

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(null)));
    await expect(fetchYouTubeMetadata(ID)).resolves.toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => Promise.reject(new SyntaxError("bad json")) }) as unknown as Response),
    );
    await expect(fetchYouTubeMetadata(ID)).resolves.toBeNull();
  });

  it("rejects invalid video IDs without making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchYouTubeMetadata("short")).resolves.toBeNull();
    await expect(fetchYouTubeMetadata("abcdefghijk!")).resolves.toBeNull();
    await expect(fetchYouTubeMetadata("https://evil.example/x")).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caps overly long title and author strings", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ title: "t".repeat(500), author_name: "a".repeat(500) })));
    const meta = await fetchYouTubeMetadata(ID);
    expect(meta?.title).toHaveLength(200);
    expect(meta?.authorName).toHaveLength(100);
  });

  it("keeps only https thumbnails from oEmbed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ title: "Clip", thumbnail_url: "https://i.ytimg.com/vi/abc/hqdefault.jpg" }),
      ),
    );
    await expect(fetchYouTubeMetadata(ID)).resolves.toMatchObject({
      thumbnailUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ title: "Clip", thumbnail_url: "javascript:alert(1)" })),
    );
    await expect(fetchYouTubeMetadata(ID)).resolves.toMatchObject({ thumbnailUrl: null });
  });

  it("returns null when the caller aborts the request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        });
      }),
    );

    const controller = new AbortController();
    const pending = fetchYouTubeMetadata(ID, controller.signal);
    controller.abort();
    await expect(pending).resolves.toBeNull();
  });

  it("returns null when the request times out", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        });
      }),
    );

    const pending = fetchYouTubeMetadata(ID);
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(pending).resolves.toBeNull();
  });
});
