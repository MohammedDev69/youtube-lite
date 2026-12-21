# Security model

YouTube Lite is a two-process app: a Next.js web app that proxies `/api/*` to a NestJS API. The API stores records in PostgreSQL, uses Redis (BullMQ) for upload jobs, and stores media in local disk or an S3-compatible bucket. There are **no accounts**. A video UUID in a URL is an unguessable capability link; anyone with the link can view or play that video. Do not treat video URLs as private.

## What the platform refuses to do

- No YouTube iframe/embed. CSP sets `frame-src 'none'` and no player frame code exists. YouTube links are classified on the server, public metadata (title, channel, thumbnail) is fetched from the official YouTube Data API or official oEmbed endpoint, and the record is marked unplayable.
- No stream-URL extraction, signature deciphering, DRM bypass, or access-control bypass.
- No proxy of arbitrary user URLs beyond the verified direct media URL redirect (see below); the API never fetches or re-hosts third-party media except for the metadata inspection request.

## URL validation and SSRF controls (`src/lib/url-validation.ts`, `src/lib/ssrf.ts`, `src/lib/inspect.ts`)

Direct and hosted media URLs submitted to `POST /api/videos/resolve` must pass, in order:

1. `https:` scheme only, default port 443, no embedded credentials, length ≤ 2048.
2. Hostname must match the server's `MEDIA_ALLOWED_HOSTS` allowlist (exact host or `*.subdomain` wildcard; IP literals, `localhost`, and `.local` names are rejected when parsing the allowlist).
3. Every DNS answer for the hostname is resolved before any request and must be a public address; private, loopback, link-local, CGNAT, multicast, reserved, and unspecified ranges are rejected. Re-validation happens for every redirect target.
4. Up to 3 redirects are followed manually. Each hop is re-validated (scheme, port, allowlist, DNS/public IP) before it is requested.
5. The inspection request is `HEAD` (falling back to a one-byte ranged `GET` only when `HEAD` returns 405/501) with an 8-second timeout, `redirect: "manual"`, and no cookies.
6. The response `Content-Type` must be an accepted media type and match the detected format (MP4/WebM/HLS/DASH). Plain HTML, JSON, or mismatched MIME types are rejected.
7. The final verified URL — not the submitted URL — is what gets stored and later redirected to from `GET /api/videos/:id/stream`; that redirect also re-validates the stored URL against the current allowlist.

Mux and Cloudflare Stream links are recognized by their documented URL shapes, converted to the provider's documented playback URL (`stream.mux.com/<playbackId>.m3u8`, `customer-*.cloudflarestream.com/<uid>/manifest/video.m3u8`), and then go through the same allowlist + inspection checks before being marked playable. S3/R2 links are recognized only under operator-configured public base URLs (`S3_PUBLIC_BASE_URL`, `R2_PUBLIC_BASE_URL`). If inspection fails, the request fails; no playback URL is invented or stored.

Residual risk: DNS is checked before `fetch`, and Node resolves again when connecting. A hostname you allowlist that is controlled by an attacker could theoretically rebind between the check and the request. Only allowlist hosts you control or trust. Inspection never returns upstream response bodies to the client.

## Upload validation (`server/src/videos/`)

- `upload` and `subtitle` multipart fields only (Multer disk storage into `UPLOAD_TEMP_DIR`), with field-count and body-size limits; total file size is capped again by `MAX_UPLOAD_BYTES`.
- Declared extension/MIME must be one of MP4/MOV/M4V/WebM/MKV; MIME must be consistent with the extension.
- Magic bytes are sniffed after upload (`ftyp` for ISO-BMFF, EBML header for WebM/Matroska). A renamed text/executable file is rejected even if the extension is `.mp4`.
- Real decoding is done by `ffprobe`; a file without a video stream or with unreadable duration is rejected. Duration above `MAX_DURATION_SECONDS` is rejected before transcoding.
- Subtitles must be UTF-8 WebVTT (`WEBVTT` header, no NUL/binary bytes), ≤ `MAX_SUBTITLE_BYTES`, with a safe BCP-47-like language tag. Stored under a key derived from the sanitized language, served as `text/vtt`.
- Titles are control-character-stripped and capped at 140 chars.
- Temp files are always deleted (success or failure). On any processing failure, partial HLS/DASH/poster outputs and the source object are removed.

## FFmpeg/FFprobe execution

- Binaries are spawned with `child_process.spawn` and an **argument array** — no shell, no string interpolation of user input into a command line.
- Input is always a local file downloaded from our own storage; remote URLs are never passed to FFmpeg.
- Encoder parameters, codecs, filters, and segment names are fixed in code. Only the source dimensions, FPS presence, and measured duration (from `ffprobe`) influence arguments, and numbers are validated/clamped.
- `-nostdin` is passed, stdout/stderr are captured (stderr bounded), a timeout scales with duration and kills the process, and `windowsHide: true` is set. DASH segments are written relative to a dedicated per-job working directory.
- Renditions come from fixed presets (360p–1080p), never larger than the source height.

## Streaming routes (`GET /api/videos/:id/stream...`)

- Uploaded HLS master/media playlists are rewritten server-side: every URI is replaced with `/api/videos/:id/stream/hls/<rendition>/<segment>`. External URLs, traversal paths, and names that do not match `^[A-Za-z0-9._-]+\.(ts|m4s)$` are dropped, and the rendition name must match the stored rendition list. Client-supplied segment names are validated with the same rules before any storage lookup.
- Storage keys are generated by the server (`videos/<uuid>/...`). The local adapter additionally resolves keys under `STORAGE_LOCAL_DIR` and rejects anything escaping that root.
- With local storage and no CDN, segments are served with range support and `Content-Type` from the extension; with S3/R2, the API issues short-lived presigned `302` redirects (600 s). If `CDN_BASE_URL` or a public bucket URL is configured, playlists/segments redirect to the CDN instead so the API is out of the media path.
- Poster and subtitle routes accept only the video UUID; there is no file-path parameter.

## API hardening

- Global validation with shared Zod schemas; video IDs are checked against a UUID pattern before querying (non-UUIDs → 404).
- Errors are returned as `{ ok: false, error: { code, message } }`; unexpected errors are logged server-side and returned as generic `INTERNAL_ERROR`.
- Rate limits (Redis fixed-window counter, in-memory fallback if Redis is down): `resolve` 30/min and `upload` 10/min and a default bucket per IP (`RATE_LIMIT_*`, window default 60 s). Set `TRUST_PROXY=true` only behind a proxy you control so client IPs come from `X-Forwarded-For`. `Retry-After` and `X-RateLimit-*` headers are set.
- CORS allows only the configured `WEB_ORIGIN` with `GET, POST, OPTIONS` and a small header allowlist.
- Helmet sets `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin` (needed for media redirects), HSTS in production, and disables `X-Powered-By`. Swagger can be turned off with `SWAGGER_ENABLED=false`.
- Request timeouts: HTTP server allows long uploads (30 min), headers 60 s; inspection fetches 8 s; YouTube metadata fetches 6 s.
- Next.js sends CSP (`default-src 'self'`, `frame-src 'none'`, `object-src 'none'`, `frame-ancestors 'none'`, `media-src 'self' https: blob:`), `X-Frame-Options: DENY`, `nosniff`, and a restrictive `Permissions-Policy`. `'unsafe-inline'` is present for scripts/styles only because Next.js hydration requires it.

## Secrets and deployment

- `.env` files are gitignored; only `.env.example` files are tracked. Never commit `DATABASE_URL` credentials, S3/R2 keys, or `YOUTUBE_API_KEY`.
- Use least-privilege bucket credentials (read/write only the media prefix if possible). Presigned URLs are generated with the same credentials; if you front the bucket with a CDN, do not expose bucket listing.
- Run behind HTTPS-terminating reverse proxy or load balancer; keep the API port internal if possible so only the Next.js server reaches it.
- Redis has no auth by default in the compose file; bind it to the internal network or enable `requirepass`/TLS and use `rediss://` in `REDIS_URL` for production.
- Optional DASH output is off by default (`ENABLE_DASH=false`); uploaded DASH assets are single-rendition (highest HLS rendition), not a full adaptive ladder.

## Known limitations / out of scope

- No authentication, per-user ownership, or deletion UI. Anyone who can reach the API can resolve links and upload within rate limits (set network/proxy-level access controls or add auth before public multi-tenant use).
- Failed uploads keep their DB row with status `FAILED` and error message (no retry UI or cleanup job yet). Successful uploads delete the original source unless `KEEP_SOURCE=true`.
- The rate limiter is per-process when Redis is unavailable; when Redis is up it is shared but fixed-window (bursty at window edges).
- `GET /api/videos` lists every ready/processing/failed upload publicly by design; resolved links are not listed.
- Video "privacy" relies solely on UUID unguessability; sharing the API origin exposes `GET /api/videos/:id` to anyone with the ID.
- Inspection of hosted/direct URLs trusts the remote host's `Content-Type` and status headers. Playback itself still depends on the browser being able to fetch the host (CORS for hls.js/dash.js), which the server cannot verify without loading media.
- Full-stack behavior against real PostgreSQL/Redis/Docker was not executed in the development environment where this was built (none were installed); those paths are covered by code, unit/HTTP tests with fakes, real FFmpeg integration tests, and Playwright UI tests with mocked API responses. See `docs/IMPLEMENTATION_REPORT.md`.
