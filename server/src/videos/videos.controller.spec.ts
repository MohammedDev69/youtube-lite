import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AppError } from "../common/app-error";
import { AllExceptionsFilter } from "../common/all-exceptions.filter";
import { RateLimitGuard } from "../common/rate-limit.guard";
import { loadConfig, ENV } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { UploadsService } from "./uploads.service";
import { VideosController } from "./videos.controller";
import { VideosService } from "./videos.service";

const rows = new Map<string, Record<string, unknown>>();
const storedFiles = new Map<string, string>();

const videosService = {
  resolve: vi.fn(),
  status: vi.fn(async (id: string) => ({ row: await videosService.findRow(id) })),
  findRow: vi.fn(async (id: string) => {
    const row = rows.get(id);
    if (!row) throw new AppError("VIDEO_NOT_FOUND");
    return row;
  }),
};

const storageService = {
  publicUrl: vi.fn(() => null),
  exists: vi.fn(async (key: string) => storedFiles.has(key)),
  getBuffer: vi.fn(async (key: string) => Buffer.from(storedFiles.get(key) ?? "")),
  getLocalPath: vi.fn(() => null),
  getSignedUrl: vi.fn(async (key: string) => `https://storage.example/signed/${key}?sig=abc`),
};

describe("VideosController (HTTP)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [VideosController],
      providers: [
        { provide: ENV, useValue: loadConfig({ MEDIA_ALLOWED_HOSTS: "media.example.com" }) },
        { provide: VideosService, useValue: videosService },
        { provide: UploadsService, useValue: { create: vi.fn() } },
        { provide: PrismaService, useValue: {} },
        { provide: StorageService, useValue: storageService },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects a resolve request without a URL using the shared error envelope", async () => {
    const response = await request(app.getHttpServer()).post("/api/videos/resolve").send({});
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });
  });

  it("returns the resolved source from POST /api/videos/resolve", async () => {
    videosService.resolve.mockResolvedValueOnce({
      ok: true,
      source: { kind: "youtube" },
      video: { id: randomUUID() },
    });
    const response = await request(app.getHttpServer())
      .post("/api/videos/resolve")
      .send({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
    expect(response.status).toBe(200);
    expect(response.body.source.kind).toBe("youtube");
  });

  it("maps AppError codes to HTTP statuses", async () => {
    videosService.resolve.mockRejectedValueOnce(new AppError("HOST_NOT_ALLOWED"));
    const response = await request(app.getHttpServer())
      .post("/api/videos/resolve")
      .send({ url: "https://evil.example/v.mp4" });
    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      ok: false,
      error: { code: "HOST_NOT_ALLOWED", message: expect.any(String) },
    });
  });

  it("redirects a playable resolved source to its verified URL", async () => {
    const id = randomUUID();
    rows.set(id, {
      id,
      kind: "RESOLVED",
      status: "READY",
      playbackUrl: "https://media.example.com/clip.mp4",
    });
    const response = await request(app.getHttpServer()).get(`/api/videos/${id}/stream`);
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("https://media.example.com/clip.mp4");
  });

  it("refuses to redirect a resolved source that is no longer allowlisted", async () => {
    const id = randomUUID();
    rows.set(id, { id, kind: "RESOLVED", status: "READY", playbackUrl: "https://evil.example/clip.mp4" });
    const response = await request(app.getHttpServer()).get(`/api/videos/${id}/stream`);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("HOST_NOT_ALLOWED");
  });

  it("returns 409 for a YouTube record, which has no independent stream", async () => {
    const id = randomUUID();
    rows.set(id, { id, kind: "RESOLVED", status: "UNPLAYABLE", playbackUrl: null });
    const response = await request(app.getHttpServer()).get(`/api/videos/${id}/stream`);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("PLAYBACK_NOT_AVAILABLE");
  });

  it("returns 404 for malformed IDs", async () => {
    const response = await request(app.getHttpServer()).get("/api/videos/not-a-uuid/status");
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("VIDEO_NOT_FOUND");
  });

  it("serves a rewritten HLS master and media playlist, and redirects segments to signed storage URLs", async () => {
    const id = randomUUID();
    rows.set(id, {
      id,
      kind: "UPLOAD",
      status: "READY",
      storagePrefix: `videos/${id}`,
      hlsKey: `videos/${id}/hls/master.m3u8`,
      renditions: [{ name: "360p" }, { name: "720p" }],
      subtitles: [],
    });
    storedFiles.set(
      `videos/${id}/hls/master.m3u8`,
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=896000,RESOLUTION=640x360,NAME=\"360p\"\n360p/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2930000,RESOLUTION=1280x720,NAME=\"720p\"\n720p/index.m3u8\n",
    );
    storedFiles.set(
      `videos/${id}/hls/360p/index.m3u8`,
      "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg_00000.ts\n#EXTINF:6.0,\nseg_00001.ts\n#EXT-X-ENDLIST\n",
    );
    storedFiles.set(`videos/${id}/hls/360p/seg_00000.ts`, "binary");

    const http = request(app.getHttpServer());
    const master = await http.get(`/api/videos/${id}/stream`);
    expect(master.status).toBe(200);
    expect(master.headers["content-type"]).toContain("mpegurl");
    expect(master.text).toContain(`/api/videos/${id}/stream/hls/360p/index.m3u8`);
    expect(master.text).toContain(`/api/videos/${id}/stream/hls/720p/index.m3u8`);

    const media = await http.get(`/api/videos/${id}/stream/hls/360p/index.m3u8`);
    expect(media.status).toBe(200);
    expect(media.text).toContain(`/api/videos/${id}/stream/hls/360p/seg_00000.ts`);

    const wrongRendition = await http.get(`/api/videos/${id}/stream/hls/1080p/index.m3u8`);
    expect(wrongRendition.status).toBe(404);

    const segment = await http.get(`/api/videos/${id}/stream/hls/360p/seg_00000.ts`);
    expect(segment.status).toBe(302);
    expect(segment.headers.location).toBe(`https://storage.example/signed/videos/${id}/hls/360p/seg_00000.ts?sig=abc`);

    const unsafe = await http.get(`/api/videos/${id}/stream/hls/360p/notes.txt`);
    expect(unsafe.status).toBe(404);
  });

  it("returns 409 while an upload is still processing", async () => {
    const id = randomUUID();
    rows.set(id, { id, kind: "UPLOAD", status: "PROCESSING", storagePrefix: `videos/${id}`, hlsKey: null, renditions: [] });
    const response = await request(app.getHttpServer()).get(`/api/videos/${id}/stream`);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("PLAYBACK_NOT_AVAILABLE");
  });
});
