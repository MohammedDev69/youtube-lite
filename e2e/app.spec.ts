import { expect, test, type Page } from "@playwright/test";
import type { ConfigResponse, VideoDto } from "../src/lib/contracts";

const NOW = "2026-12-21T10:00:00.000Z";

const CONFIG: ConfigResponse = {
  allowedHosts: ["media.example.com", "stream.mux.com"],
  maxUploadBytes: 2 * 1024 * 1024 * 1024,
  maxSubtitleBytes: 1024 * 1024,
  acceptedUploadTypes: [".mp4", ".mov", ".m4v", ".webm", ".mkv"],
  youtubeMetadataEnabled: true,
  dashEnabled: false,
  storageDriver: "local",
  sourceIndicators: [
    { kind: "mp4", label: "Direct MP4", playable: true, note: "Progressive HTTP." },
    { kind: "webm", label: "Direct WebM", playable: true, note: "Native WebM." },
    { kind: "hls", label: "HLS", playable: true, note: "hls.js or native HLS." },
    { kind: "dash", label: "MPEG-DASH", playable: true, note: "dash.js." },
    { kind: "authorized_hosted", label: "Mux / Cloudflare Stream", playable: true, note: "Hosted playback." },
    { kind: "youtube", label: "YouTube (metadata only)", playable: false, note: "No iframe, no extraction." },
  ],
  upload: { enabled: true, maxBytes: 2 * 1024 * 1024 * 1024, note: "Authorized uploads are transcoded." },
};

function makeVideo(overrides: Partial<VideoDto> = {}): VideoDto {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    kind: "RESOLVED",
    status: "READY",
    title: "Clip from CDN",
    authorName: null,
    thumbnailUrl: null,
    sourceType: "mp4",
    provider: "direct",
    playback: {
      playable: true,
      protocol: "progressive",
      format: "mp4",
      url: "https://media.example.com/clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 5_000_000,
      acceptsRanges: true,
      dashUrl: null,
    },
    posterUrl: null,
    durationSeconds: 42,
    width: 1280,
    height: 720,
    sizeBytes: 5_000_000,
    videoCodec: null,
    audioCodec: null,
    progress: 100,
    error: null,
    renditions: [],
    subtitles: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const YOUTUBE_VIDEO = makeVideo({
  id: "22222222-2222-4222-8222-222222222222",
  status: "UNPLAYABLE",
  title: "Public YouTube title",
  authorName: "Public Channel",
  sourceType: "youtube",
  provider: "youtube",
  playback: {
    playable: false,
    reason: "YOUTUBE_REQUIRES_AUTHORIZED_SOURCE",
    message:
      "YouTube watch links are recognized for their public metadata only. Independent playback needs an authorized direct MP4, WebM, HLS, or DASH source, or a copy of the video you are allowed to distribute.",
  },
  durationSeconds: null,
  width: null,
  height: null,
  sizeBytes: null,
  progress: 100,
});

const PROCESSING_VIDEO = makeVideo({
  id: "33333333-3333-4333-8333-333333333333",
  kind: "UPLOAD",
  status: "PROCESSING",
  title: "Holiday clip",
  provider: "upload",
  sourceType: "mp4",
  playback: { playable: false, reason: "PROCESSING", message: "This video is still being prepared for streaming." },
  progress: 42,
});

interface MockOptions {
  resolve?: { status?: number; body: unknown };
  video?: VideoDto;
  list?: VideoDto[];
  upload?: { status: number; body: unknown };
}

async function mockApi(page: Page, options: MockOptions = {}): Promise<void> {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (path === "/api/config" && method === "GET") return route.fulfill({ json: CONFIG });
    if (path === "/api/videos" && method === "GET") return route.fulfill({ json: { items: options.list ?? [] } });
    if (path === "/api/videos/resolve" && method === "POST") {
      if (options.resolve) {
        return route.fulfill({ status: options.resolve.status ?? 200, json: options.resolve.body });
      }
      return route.fulfill({ status: 500, json: { ok: false, error: { code: "INTERNAL_ERROR", message: "No mock." } } });
    }
    if (path === "/api/videos/upload" && method === "POST") {
      const upload = options.upload ?? {
        status: 415,
        body: { ok: false, error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Only MP4 and WebM containers are accepted." } },
      };
      return route.fulfill({ status: upload.status, json: upload.body });
    }
    if (/^\/api\/videos\/[^/]+$/.test(path) && method === "GET") {
      return route.fulfill({ json: options.video ?? makeVideo() });
    }
    return route.fulfill({ status: 404, json: { ok: false, error: { code: "NOT_FOUND", message: "Not mocked." } } });
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return Math.max(root.scrollWidth, document.body.scrollWidth) - window.innerWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("home page", () => {
  test("shows the URL console, honest source indicators, and recent uploads without overflow", async ({ page }) => {
    const upload = makeVideo({
      id: "44444444-4444-4444-8444-444444444444",
      kind: "UPLOAD",
      provider: "upload",
      title: "My first upload",
      durationSeconds: 95,
    });
    await mockApi(page, { list: [upload] });
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1 })).toContainText("Your link.");
    await expect(page.locator("#media-url")).toBeVisible();
    await expect(page.getByRole("button", { name: "Open video" })).toBeVisible();

    const indicators = page.locator("#sources-heading").locator("xpath=ancestor::section").locator("li");
    await expect(indicators).toHaveCount(6);
    await expect(indicators.filter({ hasText: "Direct MP4" })).toContainText("Independent playback");
    await expect(indicators.filter({ hasText: "YouTube (metadata only)" })).toContainText("Metadata only");

    await expect(page.getByRole("link", { name: /My first upload/ })).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("surfaces a rejected resolve request instead of navigating", async ({ page }) => {
    await mockApi(page, {
      resolve: {
        status: 403,
        body: { ok: false, error: { code: "HOST_NOT_ALLOWED", message: "Blocked by test policy." } },
      },
    });
    await page.goto("/");

    await page.locator("#media-url").fill("https://media.example.com/clip.mp4");
    await expect(page.locator("#detected-source-type")).toHaveText("Direct MP4");
    await page.getByRole("button", { name: "Open video" }).click();

    const alert = page.locator("#url-error");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Blocked by test policy.");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("iframe")).toHaveCount(0);
  });

  test("reports an upload rejection from the server", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");

    await page.locator("#upload-file").setInputFiles({
      name: "clip.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("not really a video"),
    });
    await page.getByRole("button", { name: "Upload & process" }).click();
    await expect(page.getByText("Only MP4 and WebM containers are accepted.")).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("watch page", () => {
  test("resolves a direct MP4 and mounts the Media Chrome player on its own page", async ({ page }) => {
    const video = makeVideo();
    await mockApi(page, {
      video,
      resolve: {
        body: {
          video,
          source: {
            inputUrl: "https://media.example.com/clip.mp4",
            canonicalUrl: "https://media.example.com/clip.mp4",
            kind: "mp4",
            provider: "direct",
            providerLabel: null,
          },
          metadata: {
            title: "Clip from CDN",
            authorName: null,
            thumbnailUrl: null,
            videoId: null,
            format: "mp4",
            mimeType: "video/mp4",
            sizeBytes: 5_000_000,
            acceptsRanges: true,
          },
        },
      },
    });
    await page.goto("/");

    await page.locator("#media-url").fill("https://media.example.com/clip.mp4");
    await page.getByRole("button", { name: "Open video" }).click();

    await expect(page).toHaveURL(new RegExp(`/watch/${video.id}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Clip from CDN" })).toBeVisible();
    await expect(page.locator("media-controller video")).toBeVisible();
    await expect(page.locator("media-control-bar")).toHaveCount(1);
    await expect(page.locator("#playback-quality")).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(page.locator("section[aria-label='Video player']")).toContainText("MP4");
    await expectNoHorizontalOverflow(page);
  });

  test("keeps a YouTube link metadata-only: no player, no iframe, no embedded frame URL", async ({ page }) => {
    await mockApi(page, { video: YOUTUBE_VIDEO });
    await page.goto("/");

    await page.locator("#media-url").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    await expect(page.locator("#detected-source-type")).toHaveText("YouTube — metadata only");
    await expect(page.getByRole("button", { name: "Open video" })).toBeVisible();
    // Do not resolve over the mocked list; go straight to the watch URL instead.
    await page.goto(`/watch/${YOUTUBE_VIDEO.id}`);

    await expect(page.getByRole("heading", { level: 2, name: "Public YouTube title" })).toBeVisible();
    await expect(page.getByText("Public Channel").first()).toBeVisible();
    await expect(page.getByText("Metadata only").first()).toBeVisible();
    await expect(page.getByText(/does not embed the player/)).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
    await expect(page.locator("iframe")).toHaveCount(0);
    const html = await page.content();
    expect(html).not.toContain("youtube-nocookie");
    expect(html).not.toContain("youtube.com/embed");
    await expectNoHorizontalOverflow(page);
  });

  test("shows an upload processing state with live progress", async ({ page }) => {
    await mockApi(page, { video: PROCESSING_VIDEO });
    await page.goto(`/watch/${PROCESSING_VIDEO.id}`);

    await expect(page.getByRole("heading", { name: "Preparing this video" })).toBeVisible();
    const progress = page.getByRole("progressbar", { name: "Processing progress" });
    await expect(progress).toHaveAttribute("aria-valuenow", "42");
    await expect(page.locator("video")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });
});
