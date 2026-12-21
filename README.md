# YouTube Lite

An independent video streaming platform: a Next.js 16 web app, a NestJS 12 API, PostgreSQL + Prisma, Redis + BullMQ, and FFmpeg for adaptive HLS (optional DASH) transcoding of authorized uploads.

Paste a direct MP4, WebM, HLS, or DASH link from an allowlisted host, or upload a video you own, and watch it on a dedicated player page with Media Chrome controls. **YouTube links are recognized for their public metadata only** — there is no YouTube iframe/embed, no stream extraction, no DRM or access-control bypass, and no silent substitution of another video.

> Not affiliated with YouTube or Google. Use it only with media you own, operate, or are authorized to distribute.

## What plays here

| Source | Independent playback | How |
| --- | --- | --- |
| Direct MP4 / M4V / MOV | Yes | Verified server-side, then native `<video>` progressive playback from the allowlisted host. |
| Direct WebM | Yes | Native `<video>` where the browser supports the codecs. |
| HLS (`*.m3u8`) | Yes | Native HLS on Safari; `hls.js` (lazy-loaded) elsewhere; quality options from real manifest levels. |
| MPEG-DASH (`*.mpd`) | Yes, with MSE | `dash.js` (lazy-loaded); quality options from real representations; clear error if unsupported. |
| Mux / Cloudflare Stream | Yes, after inspection | Recognized from documented URL shapes, converted to the documented playback URL, then allowlist + inspection checked. |
| S3-compatible / Cloudflare R2 | Yes, after inspection | Only under configured public base URLs (`S3_PUBLIC_BASE_URL`, `R2_PUBLIC_BASE_URL`); allowlist + inspection apply. |
| Uploaded MP4/MOV/M4V/WebM/MKV | Yes, after processing | BullMQ job → FFprobe → FFmpeg HLS ladder (360p–1080p, source permitting) + optional DASH + poster; served through rewritten playlists/segments from local storage or signed S3/R2 redirects. Optional WebVTT subtitles. |
| YouTube watch / youtu.be / Shorts / Live / embed video links | **No — metadata only** | Public title, channel, thumbnail via official YouTube Data API (if `YOUTUBE_API_KEY` is set) or official oEmbed. No player, no frame, no stream URLs. |

Channel, playlist, and other YouTube pages are rejected with `YOUTUBE_LINK_UNSUPPORTED`. Everything else is rejected with an explicit error (`HOST_NOT_ALLOWED`, `UNSUPPORTED_FORMAT`, `UNSAFE_TARGET`, …) — nothing is fabricated.

## Architecture

```text
Browser (Next.js App Router, React 19)
 ├─ /                      home: URL console, source indicators, recent uploads, upload panel, settings
 ├─ /watch/[id]            player page: Media Chrome player, quality select, stats slate, status states
 └─ /api/*  ──rewrite──▶  NestJS API (server/, prefix /api)
                           ├─ POST /api/videos/resolve   URL classification + SSRF-checked inspection, or YouTube metadata
                           ├─ POST /api/videos/upload    Multer disk temp → magic-byte sniff → storage → BullMQ job
                           ├─ GET  /api/videos/:id/...   video record, status, metadata, stream, HLS/DASH/subtitles/poster
                           ├─ GET  /api/videos           recent uploads (library)
                           ├─ GET  /api/health, /api/config, /api/docs (Swagger)
                           ├─ RateLimitGuard (Redis fixed window, in-memory fallback) + Zod validation + error filter
                           ├─ Prisma ──▶ PostgreSQL (Video rows)
                           ├─ BullMQ worker (same process) ──▶ FFprobe → FFmpeg HLS/DASH/poster ──▶ storage
                           ├─ Redis (queue + cache + rate limits; boot continues if unreachable)
                           └─ Storage adapter: local disk | S3-compatible | Cloudflare R2 (+ optional CDN redirects)
```

Shared, framework-free logic lives in `src/lib/**` and is imported by both the web app and the API (via relative imports): Zod contracts (`contracts.ts`), URL allowlist/validation, DNS/SSRF checks, metadata inspection, error codes/copy, media format helpers, hosted-source detection, and YouTube parsing/metadata.

- Uploaded videos are served from the API under an application-generated UUID. HLS master/media playlists are rewritten so every URI points at `/api/videos/:id/stream/hls/...`; segments are served locally with range support or redirected to short-lived presigned storage URLs. If `CDN_BASE_URL` (or a public bucket URL) is configured, media redirects there instead.
- Resolved direct/hosted sources are not proxied: the API stores the verified URL and redirects to it (after re-checking the allowlist). The browser streams directly from that host.
- The database is never required to boot the API; `/api/health` reports degraded dependencies with HTTP 503. Resolve/upload work once PostgreSQL and Redis are available.

## Tech stack

| Layer | Libraries |
| --- | --- |
| Web | Next.js 16 (App Router, Turbopack), React 19, TypeScript 5, Tailwind CSS 4, shadcn/ui-style components (Radix Dialog/Switch, CVA, tailwind-merge), Lucide icons, `@tanstack/react-query` 5, `react-hook-form` 7 + `@hookform/resolvers` + Zod 4 |
| Playback | `media-chrome` 4 (React controls), `hls.js` 1.7, `dashjs` 5.3, native HTML5 `<video>` |
| API | NestJS 12 (`@nestjs/platform-express`, `@nestjs/swagger`, `@nestjs/bullmq`), `helmet`, `multer`, Zod 4, `ioredis` 6, `bullmq` 6, `@aws-sdk/client-s3` + presigner, `ffmpeg-static` 5, `ffprobe-static` 3 |
| Data | PostgreSQL + Prisma 6.19 |
| Tests | Vitest 5, Supertest, Testing Library, Playwright 1.66 |

## Quick start

Prerequisites: Node.js ≥ 20.9, PostgreSQL, Redis (or Docker for those two). FFmpeg/FFprobe are bundled by `ffmpeg-static`/`ffprobe-static`, no system install needed.

```bash
npm install
cd server && npm install && cd ..

# API: copy server/.env.example -> server/.env, then set DATABASE_URL and REDIS_URL
cd server
npx prisma generate
npx prisma migrate deploy
npm run dev                     # http://localhost:4000/api  (Swagger at /api/docs)

# Web (second terminal): copy .env.example -> .env.local (API_ORIGIN=http://localhost:4000)
npm run dev                     # http://localhost:3000
```

Or with Docker: `docker compose up --build` (web :3000, API :4000). Docker artifacts were authored but not executed in the build environment — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for manual production steps, storage options, migrations, and scaling.

## Configuration

Web (`.env.local` / process env):

| Variable | Default | Purpose |
| --- | --- | --- |
| `API_ORIGIN` | `http://localhost:4000` | Where Next.js proxies `/api/*`. Baked into the build for `next start` / Docker. |
| `MEDIA_ALLOWED_HOSTS` | public demo hosts | Used by the home page's instant source label and demo sample buttons. Must match the API's list. |

API (`server/.env`; full annotated list in [`server/.env.example`](server/.env.example)):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | API port. |
| `WEB_ORIGIN` | `http://localhost:3000` | CORS-allowed browser origins (comma-separated). |
| `DATABASE_URL` | local `youtube_lite` database | PostgreSQL connection. |
| `REDIS_URL` | `redis://localhost:6379` | BullMQ queue, resolve cache, rate-limit counters. |
| `MEDIA_ALLOWED_HOSTS` | demo hosts + Mux/Cloudflare demo hosts | Direct/hosted source allowlist (`host` or `*.subdomain`). Empty string denies all. |
| `STORAGE_DRIVER` | `local` | `local`, `s3`, or `r2`. |
| `STORAGE_LOCAL_DIR` | `.data/storage` | Local storage root (`local` driver). |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | — | S3-compatible / R2 settings. |
| `CDN_BASE_URL` | unset | If set, media/segment routes `302` to `<CDN_BASE_URL>/<key>`. |
| `S3_PUBLIC_BASE_URL`, `R2_PUBLIC_BASE_URL` | unset | Public bucket bases used to recognize authorized S3/R2 links as hosted sources. |
| `YOUTUBE_API_KEY` | unset | YouTube Data API v3 key; falls back to official oEmbed when unset/failing. |
| `MAX_UPLOAD_BYTES`, `MAX_SUBTITLE_BYTES`, `MAX_DURATION_SECONDS` | 2 GiB, 1 MiB, 7200 s | Upload limits. |
| `KEEP_SOURCE` | `false` | Keep original upload after processing. |
| `UPLOAD_TEMP_DIR`, `WORK_DIR` | OS temp dirs | Temp/work paths. |
| `FFMPEG_PATH`, `FFPROBE_PATH` | bundled binaries | Override FFmpeg/FFprobe executables. |
| `HLS_SEGMENT_SECONDS`, `ENABLE_DASH`, `WORKER_CONCURRENCY` | 6 s, `false`, 1 | Processing settings. |
| `RESOLVE_CACHE_TTL_SECONDS`, `RATE_LIMIT_WINDOW_SECONDS`, `RATE_LIMIT_RESOLVE`, `RATE_LIMIT_UPLOAD`, `RATE_LIMIT_DEFAULT` | 300 s, 60 s, 30, 10, 120 | Cache and rate limits. |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For` (only behind a proxy you control). |
| `SWAGGER_ENABLED` | `true` | Swagger UI at `/api/docs`. |

## API

All routes are under `/api`. JSON responses on error use `{ "ok": false, "error": { "code", "message" } }` with HTTP status mapped from the code (400/403/404/409/410/413/415/422/429/500/502/503/504). Swagger UI at `GET /api/docs` describes request/response shapes; shared schemas live in `src/lib/contracts.ts`.

| Method & path | Description |
| --- | --- |
| `POST /api/videos/resolve` | Body `{ "url": "https://…" }`. Classifies YouTube (metadata only, `playable: false`), direct MP4/WebM/HLS/DASH, or recognized hosted sources (Mux, Cloudflare Stream, configured S3/R2). Inspects with allowlist + SSRF rules, stores a `RESOLVED` video row, returns `{ video, source, metadata }`. Rate-limited (`resolve` bucket). |
| `POST /api/videos/upload` | `multipart/form-data` with `file` (required), optional `title`, optional `subtitle` (WebVTT) + `subtitleLanguage` + `subtitleLabel`. Returns `202` with the `VideoDto` (`status: QUEUED`); processing continues asynchronously. Rate-limited (`upload` bucket). |
| `GET /api/videos?limit=12` | Recent uploaded videos (`{ items: VideoDto[] }`, limit 1–50, only `kind: UPLOAD`). |
| `GET /api/videos/:id` | Video DTO including `playback` capability (`playable: true` with protocol/url/format/mimeType/size/acceptsRanges/dashUrl, or `playable: false` with reason/message). |
| `GET /api/videos/:id/status` | `{ id, status, progress, error, playback, updatedAt }` for polling. |
| `GET /api/videos/:id/metadata` | Technical metadata (duration, dimensions, codecs, renditions, subtitles, `hlsUrl`, `dashUrl`) with no internal storage paths. |
| `GET /api/videos/:id/stream` | Resolved source: re-validates allowlist then `302` to the verified URL (no playback URL → `409`). Upload: rewritten HLS master playlist (`application/vnd.apple.mpegurl`) or CDN redirect; `409` while processing/failed; `403` if a stored source left the allowlist. |
| `GET /api/videos/:id/stream/hls/:rendition/index.m3u8` | Rewritten media playlist for a recorded rendition. |
| `GET /api/videos/:id/stream/hls/:rendition/:segment.ts` | Segment: local range response or `302` to a 600-second presigned storage URL (or CDN). Validates rendition + segment name. |
| `GET /api/videos/:id/stream/dash/:file` | Optional DASH manifest (`manifest.mpd`) or `.m4s` segment for uploads processed with `ENABLE_DASH=true`. |
| `GET /api/videos/:id/subtitles` | WebVTT track for the uploaded video, if any. |
| `GET /api/videos/:id/poster` | Generated poster JPEG redirect/stream. |
| `GET /api/health` | `{ status: "ok" \| "degraded", checks: { database, redis, storage, ffmpeg, ffprobe }, … }`; HTTP 503 when degraded. |
| `GET /api/config` | Public client config: allowlist, upload limits/accepted types, source indicators, storage driver, DASH flag. |

Examples:

```bash
curl -s -X POST http://localhost:4000/api/videos/resolve \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"}'

curl -s -X POST http://localhost:4000/api/videos/upload \
  -F file=@clip.mp4 -F title="My clip" -F subtitle=@captions.vtt -F subtitleLanguage=en -F subtitleLabel=English

curl -s http://localhost:4000/api/videos/<uuid>/status
curl -sI http://localhost:4000/api/videos/<uuid>/stream
```

## Scripts

Root (`package.json`):

| Command | What it does |
| --- | --- |
| `npm run dev` / `npm run build` / `npm start` | Next.js dev / production build / serve. |
| `npm run lint` | ESLint 10 (`eslint-config-next`) over the web app and shared libs. |
| `npm run typecheck` | `tsc --noEmit` for the web app. |
| `npm test` / `npm run test:watch` | Vitest (web + shared logic). |
| `npm run e2e` | Playwright against a production build (`npm run build` first) using installed Chrome. |
| `npm run check` | lint → typecheck → unit tests → build. |

Server (`server/package.json`):

| Command | What it does |
| --- | --- |
| `npm run dev` | `nest start --watch` (API + in-process BullMQ worker). |
| `npm run build` / `npm start` | `nest build` → `node dist/server/src/main.js`. |
| `npm run typecheck` | `tsc -p tsconfig.json --noEmit` (includes spec files). |
| `npm test` | Vitest (server unit, HTTP controller, real FFmpeg integration). |
| `npm run prisma:generate` / `prisma:migrate` (deploy) / `prisma:diff` | Prisma helpers. |

## Testing and verification

See [docs/IMPLEMENTATION_REPORT.md](docs/IMPLEMENTATION_REPORT.md) for the exact commands, outputs, and environment notes. Summary of what was actually run:

- Root: `npm run lint` — 0 errors, 0 warnings; `npm run typecheck` — pass; `npm test` — **214 passed / 12 files**; `npm run build` — success.
- Server: `npm run typecheck` — pass; `npm test` — **50 passed / 6 files** (includes a real `ffmpeg-static`/`ffprobe-static` integration test producing HLS, poster, and DASH); `npm run build` — success.
- Playwright E2E (`npm run e2e`, production build, installed Chrome channel, desktop + emulated Pixel 7, mocked API): **12 passed** (6 tests × 2 viewports, 29.5 s).
- Not executed: real PostgreSQL/Redis full-stack runtime, real S3/R2, real YouTube API calls, Docker image builds. These are the main unverified areas. See the report for details.

## Project structure

```text
.
├── src/                        Next.js app
│   ├── app/                    layout, home page, watch/[id] page, legacy inspect route
│   ├── components/             home-shell, url-console, upload-panel, video-library, watch-shell,
│   │                           player-panel (Media Chrome), settings-dialog, header/footer, ui/*
│   └── lib/                    shared + client logic: contracts (Zod), api client, playback-engine
│                               (hls.js/dash.js), url-validation, allowed-hosts, ssrf, inspect,
│                               media-input, hosted-sources, youtube(+metadata), media-errors,
│                               media-format, preferences, samples, inspect-handler
├── server/                     NestJS API (separate package)
│   ├── prisma/                 schema.prisma + migrations/0001_init
│   ├── src/
│   │   ├── common/             AppError, HTTP status mapping, exception filter, Zod pipe, rate-limit guard
│   │   ├── config/             env schema/defaults, /api/config controller
│   │   ├── health/             /api/health
│   │   ├── prisma/             PrismaService (boot-safe)
│   │   ├── redis/              Redis cache/rate-limit client with in-memory fallback
│   │   ├── storage/            local + S3/R2 adapter, StorageService
│   │   ├── sources/            media inspector seam, SourceResolverService (YouTube/direct/hosted)
│   │   ├── youtube/            official metadata service (Data API + oEmbed)
│   │   ├── videos/             controller, VideosService, UploadsService, upload validation, playlist
│   │   │                       rewriting, DTO mapper
│   │   └── processing/         presets, FFprobe/FFmpeg services, VideoProcessingService,
│   │                           BullMQ processor, ffmpeg integration spec
│   └── vitest.config.mts
├── e2e/app.spec.ts             Playwright UI tests (mocked API)
├── playwright.config.ts
├── Dockerfile, server/Dockerfile, docker-compose.yml, .dockerignore
├── .env.example, server/.env.example
├── docs/                       SECURITY, DEPLOYMENT, BROWSER_AND_MEDIA_SUPPORT, IMPLEMENTATION_REPORT
└── next.config.ts              /api rewrite to API_ORIGIN, CSP + security headers
```

## Limitations and honest notes

- **YouTube is metadata only.** No embedded iframe, no YouTube JS player, no stream extraction, no silent fallback. Links without metadata still show the metadata-only page.
- **No accounts or ownership.** A video UUID is an unguessable capability link; anyone with the link (or access to the API) can view or delete nothing — there is no delete endpoint/UI yet. Upload and resolve are rate-limited per IP.
- **Uploads** are processed asynchronously; if the API restarts mid-job, BullMQ retries/records the failure depending on queue state and the row may stay `PROCESSING` (no separate watchdog/reaper yet). Failed uploads remain in the library as `FAILED`.
- **DASH output** is optional and single-rendition (highest HLS rendition), not a full adaptive ladder; HLS is the adaptive path.
- **Local resolver cache** in Redis caches the full `ResolveResponse` for 300 s per URL; repeated resolves of the same URL within TTL return the cached record (same video ID) instead of creating new rows.
- **Signed URLs** for S3/R2 are 10-minute presigned GET redirects; HLS players re-request playlists/segments so long sessions may rely on refreshed playlist requests. With a CDN in front of the bucket, configure it to allow public reads of the media prefix.
- **No real-infra verification here**: PostgreSQL, Redis, and Docker were unavailable in the build environment, so full-stack flows (migrations against a live DB, upload → BullMQ → FFmpeg → playback, Docker builds) were not run end-to-end. Unit/HTTP tests use fakes for DB/queue; the FFmpeg pipeline and shared logic are tested for real; Playwright mocks the API.
- Native HLS quality selection is browser-managed (disabled in the UI); hls.js and dash.js quality lists come only from the loaded manifest.

## Documentation

- [Security model](docs/SECURITY.md)
- [Deployment guide](docs/DEPLOYMENT.md)
- [Browser and media support](docs/BROWSER_AND_MEDIA_SUPPORT.md)
- [Implementation report](docs/IMPLEMENTATION_REPORT.md)
