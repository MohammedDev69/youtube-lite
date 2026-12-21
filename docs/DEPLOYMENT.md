# Deployment guide

The app has two deployables that share code from `src/lib`:

- **Web** — Next.js 16 at the repository root (`npm run build` / `npm start`, port 3000). Proxies `/api/*` to the API origin via a Next.js rewrite.
- **API** — NestJS 12 in `server/` (`npm run build` → `node dist/server/src/main.js`, default port 4000, global prefix `/api`). Hosts REST endpoints, the BullMQ worker (in the same process), FFmpeg processing, and media streaming for uploads.

External services: **PostgreSQL** (Prisma) and **Redis** (BullMQ + rate-limit/cache with in-memory fallback). FFmpeg/FFprobe binaries come from `ffmpeg-static`/`ffprobe-static` (overridable via `FFMPEG_PATH`/`FFPROBE_PATH`).

## 1. Local development

Requirements: Node.js ≥ 20.9, npm, PostgreSQL, Redis. (Docker can provide the last two; FFmpeg does not need to be installed separately.)

```bash
# 1. Install dependencies
npm install
cd server && npm install && cd ..

# 2. Configure the API
#    Copy server/.env.example to server/.env and set DATABASE_URL / REDIS_URL.
#    Defaults: postgresql://youtube_lite:youtube_lite@localhost:5432/youtube_lite
#              redis://localhost:6379

# 3. Create the schema (apply the committed migration)
cd server
npx prisma generate
npx prisma migrate deploy
cd ..

# 4. Run the API (port 4000)
cd server && npm run dev      # or: npm run build && npm start

# 5. In another terminal, run the web app (port 3000)
#    Root .env.local: API_ORIGIN=http://localhost:4000
npm run dev
```

Open <http://localhost:3000>. Swagger UI is at <http://localhost:4000/api/docs> by default (`SWAGGER_ENABLED=true`).

The API boots even when PostgreSQL/Redis are unreachable; `GET /api/health` then returns `503` with a `degraded` body and resolve/upload requests fail with clear errors. Uploads need both PostgreSQL and Redis (queue).

## 2. Docker Compose

`docker-compose.yml` starts PostgreSQL 16, Redis 7, the API image (`server/Dockerfile`), and the web image (`Dockerfile`).

```bash
docker compose up --build
# web  http://localhost:3000
# api  http://localhost:4000/api   (Swagger: /api/docs)
```

Notes:

- The API container runs `npx prisma migrate deploy` before starting. Migrations are idempotent.
- `API_ORIGIN` is baked into the Next.js build (rewrites are compiled into the routes manifest), so the web image is built with `--build-arg API_ORIGIN=http://api:4000` (already set in compose). Rebuild the web image after changing the public API origin.
- Uploads and processed HLS output use the `storage` named volume (`/app/server/.data/storage`). One API replica only with local storage.
- These Docker files were authored but **not executed** in the environment where the project was built (no Docker available there). Treat the first `docker compose up --build` as unverified and check the build logs.

## 3. Manual production deployment

### API

```bash
cd server
npm ci
npx prisma generate
npm run build
npx prisma migrate deploy      # or run migrations as a separate release step
NODE_ENV=production node dist/server/src/main.js
```

Required/recommended environment (full list in `server/.env.example`):

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. |
| `REDIS_URL` | `redis://` or `rediss://`; required for upload processing and shared rate limits. |
| `WEB_ORIGIN` | Comma-separated browser origins allowed by CORS (e.g. `https://videos.example.com`). |
| `MEDIA_ALLOWED_HOSTS` | Direct/hosted media allowlist enforced by the API. Keep in sync with the web app's list. |
| `STORAGE_DRIVER` | `local` (default), `s3`, or `r2`. `s3`/`r2` require `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; `r2` also requires `S3_ENDPOINT`. |
| `CDN_BASE_URL` | Optional. Public base URL in front of the bucket/local media. When set, media routes `302` redirect to `<CDN_BASE_URL>/<key>` instead of proxying. |
| `YOUTUBE_API_KEY` | Optional YouTube Data API v3 key for richer metadata; otherwise official oEmbed is used. Metadata only — never playback. |
| `TRUST_PROXY` | `true` only behind a reverse proxy you control (so rate limits see real client IPs). |
| `ENABLE_DASH` | `false` by default; `true` also renders a single-rendition DASH manifest for uploads. |
| `WORKER_CONCURRENCY` | FFmpeg jobs processed in parallel per API process (1–8, default 1). CPU/RAM heavy. |
| `MAX_UPLOAD_BYTES` / `MAX_SUBTITLE_BYTES` / `MAX_DURATION_SECONDS` | Upload limits (defaults 2 GiB, 1 MiB, 2 h). |
| `STORAGE_LOCAL_DIR`, `UPLOAD_TEMP_DIR`, `WORK_DIR` | Disk paths; ensure the service user can write and has room for transcoding (multiple renditions + source). |
| `SWAGGER_ENABLED` | Set `false` to disable `/api/docs` in production. |

Run the API behind a process manager (systemd, PM2, Kubernetes). Its HTTP server allows long uploads (30 min request timeout).

### Web

```bash
npm ci
API_ORIGIN=https://api.example.com npm run build   # rewrite target baked at build time
npm start                                         # PORT env, default 3000
```

Set `MEDIA_ALLOWED_HOSTS` on the web process too (used for the home page's instant detected-source label and demo samples; home page reads it per request). Set `API_ORIGIN` to the internal or public API base URL that the **Next.js server** can reach; the browser only calls the web origin because `/api/*` is proxied.

### Reverse proxy notes

- Terminate TLS at your proxy/load balancer. The web app emits CSP in production with `upgrade-insecure-requests`.
- The web app's CSP allows media from `https:` and `blob:` and `connect-src 'self' https:`. HLS/DASH sources must be reachable over HTTPS by the browser.
- If you serve the API to the browser directly, configure CORS (`WEB_ORIGIN`) and allow the `Range` header. Simpler: keep the API internal and let Next.js proxy `/api/*`.
- Upload size limits must also be raised at the proxy (e.g. nginx `client_max_body_size`) to match `MAX_UPLOAD_BYTES`; otherwise the proxy rejects large uploads with its own error page.
- Do not cache `/api/videos/*` responses at the proxy: playlists and status are `no-store`/private. Segments behind signed URLs are cacheable.

## 4. Database migrations

- Schema: `server/prisma/schema.prisma` (single `Video` table + enums).
- Committed migration: `server/prisma/migrations/0001_init/migration.sql`.
- Apply: `cd server && npx prisma migrate deploy` (reads `DATABASE_URL`).
- Create a new migration during development: `npx prisma migrate dev --name <change>`.
- Preview SQL for schema changes: `npm run prisma:diff` in `server/` (diff against an empty database; use `prisma migrate diff --from-migrations ...` for incremental diffs).

## 5. Scaling and operations

- **API replicas**: safe with S3/R2 (`STORAGE_DRIVER=s3|r2`) plus shared PostgreSQL/Redis. With `STORAGE_DRIVER=local`, every replica must mount the same volume and serve range requests from it.
- **Workers**: the BullMQ worker runs inside the API process (`WORKER_CONCURRENCY`). For dedicated workers, run more API replicas with the same `REDIS_URL`/database/storage or split later; jobs are idempotent per video ID (a `FAILED` row is not retried automatically).
- **Health checks**: `GET /api/health` checks database, Redis, storage, FFmpeg, FFprobe and returns `503` when any is down. Use `GET /api/config` for a lightweight liveness probe that does not touch dependencies.
- **Backups**: back up PostgreSQL (`Video` rows contain storage keys) and the storage bucket/volume together. `pgdata` and the `storage` volume in compose.
- **Retention**: processed HLS/DASH files are kept indefinitely. The original upload is deleted after successful processing unless `KEEP_SOURCE=true`; temp/work dirs are cleaned per job.
- **YouTube**: with `YOUTUBE_API_KEY` set, metadata uses the Data API v3 (`videos?part=snippet`), falling back to oEmbed on failure; without a key, oEmbed is used directly. Outbound HTTPS to `www.googleapis.com` / `www.youtube.com` must be allowed.
