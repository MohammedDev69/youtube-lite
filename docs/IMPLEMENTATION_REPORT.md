# Implementation report

Date: 2026-12-21. Environment: Windows, Node 24.18.0, npm 12, repository root `E:\Projects\YouTubeLite`. No PostgreSQL, Redis, or Docker were available in this environment.

## What was built

Transformation of the previous frontend-only player (which embedded YouTube via `youtube-nocookie.com`) into an independent streaming platform:

1. **Removed all YouTube playback**: iframe/embed code and embed URL builder deleted; CSP sets `frame-src 'none'`; YouTube links are classified on the server and only public metadata (title, channel, thumbnail) is fetched through the official YouTube Data API v3 (when `YOUTUBE_API_KEY` is set) or official oEmbed, with timeouts and graceful fallback to a metadata-only "unplayable" record.
2. **Shared domain layer** (`src/lib/**`) extended with Zod 4 contracts for every API payload, DASH support in format detection/inspection, hosted-source recognition (Mux, Cloudflare Stream, configured S3/R2 public bases), error codes for the new failure modes, and oEmbed thumbnail support.
3. **NestJS API** (`server/`): resolve/upload/library/status/metadata/stream/HLS/DASH/subtitles/poster/health/config endpoints, Swagger at `/api/docs`, global Zod-style validation pipe, `AppError` + exception filter returning `{ ok: false, error: { code, message } }`, helmet + CORS, Redis-backed fixed-window rate limiting with in-memory fallback, boot-safe Prisma service, optional S3/R2 storage adapter with presigned URLs, BullMQ queue + in-process worker, FFprobe/FFmpeg pipeline generating adaptive HLS (360p–1080p presets capped to source height, H.264/AAC), master playlist, poster, and optional single-rendition DASH.
4. **Security**: allowlist + HTTPS-only + public-IP-only DNS resolution + manual redirect validation + MIME-checked inspection; upload MIME/extension checks, magic-byte container sniffing, ffprobe validation, duration/size limits, WebVTT validation, temp cleanup and failure cleanup; playlist rewriting that discards external/traversal URIs; storage key hardening + safe segment routes; signed-URL redirects for S3/R2.
5. **Database**: Prisma schema `Video` model and committed migration `server/prisma/migrations/0001_init/migration.sql`.
6. **Web app**: TanStack Query provider, typed API client with XHR upload progress, rewritten home shell (RHF + Zod URL console with instant detected-source label, paste, samples, honest source indicators from `/api/config`, recent uploads library, upload panel, settings dialog), dedicated `/watch/[id]` page with polling for processing jobs, YouTube metadata-only state, upload processing state, failed/unavailable states, and a Media Chrome player (quality selector, stats slate, error overlay with retry) driven by `playback-engine.ts` supporting progressive, native HLS, hls.js, and dash.js.
7. **Tooling/docs**: Playwright config + e2e spec, root and server `.env.example`, Dockerfiles, `.dockerignore`, `docker-compose.yml`, rewritten README and docs.

## Files

### Created — API (`server/`)
- Config/bootstrap: `server/src/main.ts`, `server/src/app.module.ts`, `server/src/config/env.ts`, `config.module.ts`, `config.controller.ts`, `server/nest-cli.json`, `server/tsconfig.json`, `server/tsconfig.build.json`, `server/vitest.config.mts`, `server/src/types/binaries.d.ts`.
- Common: `server/src/common/app-error.ts`, `all-exceptions.filter.ts`, `zod-validation.pipe.ts`, `rate-limit.guard.ts`.
- Data/infra: `server/src/prisma/prisma.module.ts`, `prisma.service.ts`, `server/src/redis/cache.service.ts`, `redis.module.ts`, `server/src/health/health.controller.ts`, `server/src/storage/{storage.module,storage.service,storage.types,local-storage.adapter,s3-storage.adapter}.ts`.
- Sources: `server/src/sources/{sources.module,source.types,source-resolver.service,media-inspector}.ts`, `server/src/youtube/{youtube.module,youtube-metadata.service}.ts`.
- Videos: `server/src/videos/{videos.module,videos.controller,videos.service,video.mapper,uploads.service,upload.validation,playlist}.ts`.
- Processing: `server/src/processing/{processing.module,presets,ffprobe.service,ffmpeg.service,processing.service,queue,video.processor}.ts`.
- Prisma: `server/prisma/schema.prisma`, `server/prisma/migrations/0001_init/migration.sql`, `server/prisma/migrations/migration_lock.toml`.
- Tests: `server/src/videos/playlist.spec.ts`, `upload.validation.spec.ts`, `videos.controller.spec.ts`, `server/src/processing/processing.spec.ts`, `ffmpeg.integration.spec.ts`, `server/src/sources/source-resolver.spec.ts`.
- Other: `server/package.json`, `server/package-lock.json`, `server/.env.example`, `server/Dockerfile`.

### Created — web, e2e, deployment
- `src/lib/{api.ts,contracts.ts,hosted-sources.ts,use-preferences.ts,query-provider.tsx}` (contracts/hosted-sources were new; api.ts replaced the old client).
- `src/components/{home-shell.tsx,url-console.tsx,upload-panel.tsx,video-library.tsx,watch-shell.tsx,player-panel.tsx}`, `src/app/watch/[id]/page.tsx`.
- `playwright.config.ts`, `e2e/app.spec.ts`, `Dockerfile`, `.dockerignore`, `docker-compose.yml`.

### Modified
- `src/lib/{media-format,media-errors,inspect,media-input,playback-engine,youtube,youtube-metadata,allowed-hosts,samples}.ts` and their tests; removed old `player-panel` iframe path and YouTube embed builder/export.
- `src/components/{site-header,site-footer,settings-dialog}.tsx`, `src/app/{layout,page,globals.css}`, `src/lib/{client-api,preferences}.ts`, `next.config.ts` (CSP + `/api` rewrite), `package.json`, `tsconfig.json` (exclude `server`, `e2e`), `eslint.config.mjs` (ignore server/e2e/artifacts), `.gitignore`, `.env.example`, `README.md`.
- `docs/{SECURITY,DEPLOYMENT,BROWSER_AND_MEDIA_SUPPORT,IMPLEMENTATION_REPORT}.md` rewritten.
- `server/package.json`, `server/vitest.config.mts` (warning-free `import.meta.dirname`, real integration test timeout config).

### Removed
- YouTube embed URL generation and embedded player UI; `server/run-test*.log`, `out.log`, `err.log` scratch logs; a stray `chunk-stream*/init-stream*` leak in `server/` from the DASH bug below.

## Migration

`server/prisma/migrations/0001_init/migration.sql` creates enums `VideoKind` (`UPLOAD`, `RESOLVED`) and `VideoStatus` (`UPLOADED`, `QUEUED`, `PROCESSING`, `READY`, `FAILED`, `UNPLAYABLE`) and table `Video` with UUID `id`, kind/status, title, sourceType/provider, originalUrl/playbackUrl, mimeType, sizeBytes (BIGINT), duration/width/height/codecs, progress, error code/message, storage keys (storagePrefix/sourceObjectKey/posterKey/hlsKey/dashKey), JSON columns renditions/subtitles/metadata, timestamps, and indexes on `(kind, createdAt)` and `status`. Apply with `cd server && npx prisma migrate deploy`.

## Actual verification results

All commands were run in this environment on 2026-12-21.

| Check | Command | Result |
| --- | --- | --- |
| Web lint | `npm run lint` | exit 0 — 0 problems |
| Web typecheck | `npm run typecheck` | exit 0 |
| Web unit tests | `npm test` | **214 passed, 12 files** (2.66 s) |
| Web production build | `npm run build` | success — routes `/`, `/_not-found`, `/api/media/inspect`, `/icon.svg`, `/watch/[id]` |
| Server typecheck | `cd server && npm run typecheck` | exit 0 |
| Server tests | `cd server && npx vitest run` | **50 passed, 6 files** (~19 s incl. real FFmpeg job) |
| Server build | `cd server && npm run build` | exit 0 (`dist/server/src/main.js`) |
| E2E | `npm run e2e` | **12 passed** (6 tests × desktop Chrome + emulated Pixel 7, 29.5 s) |
| Runtime smoke (built API) | spawn `node dist/server/src/main.js` with unreachable DB/Redis | see below |

Runtime smoke output (DB at port 59999 and Redis at 59998 intentionally unreachable, `PORT=4010`):

```text
CONFIG 200 allowedHosts=["interactive-examples.mdn.mozilla.net","test-streams.mux.dev","dash.akamaized.net","stream.mux.com","*.cloudflarestream.com"] indicators=6
CORS http://localhost:3000
HEALTH 503 degraded {"database":{"ok":false,"detail":"unreachable"},"redis":{"ok":false,"detail":"unreachable (queue processing unavailable)"},"storage":{"ok":true,"detail":null},"ffmpeg":{"ok":true,"detail":null},"ffprobe":{"ok":true,"detail":null}}
RESOLVE_BAD 400 {"ok":false,"error":{"code":"INVALID_URL",...}}
RESOLVE_EMPTY 400 {"ok":false,"error":{"code":"INVALID_REQUEST",...}}
STATUS_NOT_FOUND 404 {"ok":false,"error":{"code":"VIDEO_NOT_FOUND",...}}
SWAGGER 200 (14 paths documented)
```

### Server tests (50) breakdown
- `playlist.spec.ts` (6): master/media rewrite to API routes, external/traversal URI stripping, rendition/segment name validation.
- `upload.validation.spec.ts` (9): declared extension/MIME rules, magic-byte sniffing (accept MP4/WebM, reject fake text/empty), title sanitizing, WebVTT validation (BOM, header, binary, size).
- `processing.spec.ts` (9): rendition presets (standard ladder, aspect ratio with even rounding, downscale for tiny sources, invalid dimensions), `parseProbeOutput` (codecs, fps, audio, cover-art skip, empty input, non-JSON).
- `ffmpeg.integration.spec.ts` (2, real bundled binaries): generates a 4 s 640×360 H.264/AAC MP4 with `ffmpeg-static`, probes it with `ffprobe-static`, transcodes a real 360p HLS rendition (2 s segments, master playlist, ≥2 `.ts` segments, poster JPEG, DASH manifest + `.m4s` files) and runs the output playlists through the production rewriters.
- `source-resolver.spec.ts` (15): YouTube metadata-only contract (no playback URL, metadata fallback, unsupported YouTube page types), direct MP4/WebM/HLS/DASH mapping, inspection error propagation/status mapping, Mux recognition requiring inspection + allowlist, S3/R2 hosted recognition via configured bases, no fabricated playback when inspection fails.
- `videos.controller.spec.ts` (9, Nest Testing + Supertest with fake services + real exception filter): invalid body envelope, resolve response pass-through, AppError → HTTP status mapping, `302` redirect for verified direct source, `403` when stored source leaves allowlist, `409` for YouTube record and processing upload, `404` for malformed IDs, rewritten master/media playlists and segment `302` to signed storage URL, unsafe segment rejection, rendition validation.

### E2E tests (6 scenarios × 2 projects)
Home: URL console/indicators/library render without iframes or horizontal overflow; rejected resolve shows server error and stays on `/`; upload rejection shows server error. Watch page: resolve direct MP4 → navigation to `/watch/:id`, Media Chrome `media-controller`/`<video>`/`media-control-bar`/quality select mounted; YouTube link renders metadata-only state with no `<video>`, no `<iframe>`, and no `youtube-nocookie`/`youtube.com/embed` in HTML; processing upload shows progress state. API responses are mocked with `page.route`; the Next.js production build runs via `next start`.

### Notable bugs found and fixed during verification
- Real FFmpeg integration test revealed `ffmpeg -f dash` resolves relative segment templates against the **process cwd**, leaking `chunk-stream*.m4s` / `init-stream*.m4s` into `server/` and leaving the output directory without segments. Fixed by spawning FFmpeg with `cwd: outputDir` for DASH generation; test now passes and the leaked files were removed.
- Prisma `onModuleInit` awaited `$connect`, blocking API startup when PostgreSQL was unreachable. Changed to fire-and-forget connect with logging; `/api/health` reports degraded instead (verified in smoke test).
- `ffmpeg-static` and Prisma binaries required npm 12 `allowScripts` approval (already present in `package.json`).

## Not executed / unverified

- **No real PostgreSQL or Redis** was available: migrations were never applied against a live server; `ResolvedSource` creation, upload row creation, BullMQ job round-trip, and the full upload → processing → playback flow were not run end-to-end. They are covered by HTTP tests with fakes, the real FFmpeg pipeline test, and Prisma schema/migration review.
- **Docker**: `Dockerfile`, `server/Dockerfile`, and `docker-compose.yml` were authored but never built or started (no Docker here). Possible issues (network access for Prisma/ffmpeg-static binaries during image build, Prisma CLI presence in the runtime image) are untested.
- **Real S3 / Cloudflare R2** storage and CDN redirects were not exercised. Local storage path was exercised in smoke/tests.
- **Playwright**: `npx playwright install chromium` failed to download in this environment (network timeout). E2E was run with the locally installed **Google Chrome** via `channel: "chrome"`; other browsers were not run. Playwright browser binaries are not required when Chrome is installed.
- **YouTube API / oEmbed**: not called live (no network call to googleapis/youtube in tests); the server's Data API parsing code was not exercised against real responses (oEmbed parser is unit tested with mocked fetch).
- **Real media playback decoding** in a browser was not tested: E2E verifies player mounting and UI states with mocked API and a non-existent media URL (the player may show its error overlay). hls.js/dash.js playback logic is covered by Vitest unit tests in `src/lib/playback-engine.test.ts` with fake media elements/engines.
- **Next.js production E2E** ran against mocked API routes; the live Next → Nest proxy path (`API_ORIGIN`) was not exercised in a browser (smoke test hit Nest directly).
