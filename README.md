# YouTube Lite

A lightweight web video player for **YouTube** links and direct **MP4**, **WebM**, and **HLS** streams. Paste a link, press Play, and the video plays right on the page. No account, no upload, no database, no media proxy.

Built for phones and low-power tablets: native HTML5 controls for direct media, YouTube's official embedded player for YouTube links, a dark charcoal interface with a restrained violet accent, and hls.js loaded **only** when a browser needs it.

> YouTube Lite is not affiliated with YouTube or Google. Use it only with media you own, operate, or are authorized to distribute or embed.

## Features

- **YouTube links on the page** — paste a `youtube.com/watch`, `youtu.be`, Shorts, Live, or embed link (with or without `https://`) and it plays in YouTube's official privacy-enhanced embed (`youtube-nocookie.com`) inside the player. No extraction, no download, no redirect to YouTube; the link is parsed locally and never sent to this site's server. The video's official oEmbed title and channel name are shown under the player when YouTube provides them.
- **Explicit source detection** — the URL console labels what it recognized before you press Play: `YouTube video`, `Direct MP4`, `Direct WebM`, `HLS playlist`, `Direct media link`, `Host not allowed`, `Not a YouTube video`, or `Unsupported link`.
- **Direct URL playback** — paste a direct link or pick one of the enabled demo streams.
- **Progressive MP4 and WebM** through the browser's native `<video>` element. The app server never downloads or buffers media; byte-range seeking works whenever the media host supports `Range`.
- **HLS with automatic fallback** — native HLS when the browser reports support, otherwise `hls.js` (dynamically imported as a separate chunk).
- **HLS quality control** — when hls.js is active, quality options come from the manifest's real levels (`Auto` plus declared resolutions/bitrates). Native HLS quality stays browser-managed and is shown as `Auto` (disabled).
- **Playback controls** — native play/pause/seek/volume/captions/fullscreen, plus a touch-sized playback-speed selector, HLS quality selector, and a fullscreen button that keeps the toolbar and metadata visible.
- **Honest media slate** — format, current playback resolution, duration, and live playback status (`Loading`, `Ready`, `Playing`, `Paused`, `Buffering`, `Ended`, `Error`). For YouTube links it shows `YouTube / Official embed` and `Embedded / YouTube player` instead of inventing stream details.
- **Strict URL and host validation** — shared client/server rules, a configurable media-host allowlist, DNS + public-IP checks, and redirect re-validation on the server.
- **Clear errors** — invalid URLs, blocked hosts, unsupported formats, 401/403/410 expired links, 404s, CORS/host blocks, unsupported codecs, HLS failures, DRM-protected streams, and 30-second playback/stall timeouts. Loading can never spin forever.
- **Two device-local preferences** — *Data saver for HLS* (caps automatic quality to the player size, on by default) and *Remember my last link* (off by default).
- **Tablet-minded footprint** — no database, no auth, no analytics, no animation library, no autoplay on page load, and hls.js excluded from the initial bundle.

## Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19, TypeScript 5 |
| Styling | Tailwind CSS 4, shadcn/ui-style components (Radix Dialog + Switch, CVA, `tailwind-merge`) |
| Icons / fonts | Lucide icons, Manrope + JetBrains Mono via `next/font` (self-hosted at build) |
| Playback | Native HTML5 `<video>`, `hls.js` 1.7 (lazy-loaded), YouTube official IFrame embed (`youtube-nocookie.com`) |
| Backend | One Next.js Route Handler (`POST /api/media/inspect`) on the Node.js runtime |
| Tests | Vitest 5 |

## Requirements

- Node.js **20.9 or newer** (built and verified on Node 24.18)
- npm (a `package-lock.json` is included)

## Quick start

```bash
npm install
cp .env.example .env.local   # optional: the defaults already enable the two demo hosts
npm run dev
```

Open <http://localhost:3000>. On PowerShell use `Copy-Item .env.example .env.local` instead of `cp`.

Paste any YouTube video link to play it on the page, click **MP4 Flower**, **WebM Flower**, or **HLS Mux test** to verify direct playback, or paste any direct link from an enabled host.

### Production locally

```bash
npm run build
npm start
```

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `MEDIA_ALLOWED_HOSTS` | No | `interactive-examples.mdn.mozilla.net,test-streams.mux.dev` | Comma-separated allowlist of media hosts. Exact hosts (`media.example.com`) and subdomain wildcards (`*.cdn.example.com`) are supported. If the variable is **unset**, the two public demo hosts are used. If it is set to an **empty value**, every host is denied. |
| `INSPECT_RATE_LIMIT` | No | `30` | Requests allowed per client bucket per window on the inspect endpoint (1–10000). |
| `INSPECT_RATE_WINDOW_MS` | No | `60000` | Rate-limit window in milliseconds (1000–3600000). |

`MEDIA_ALLOWED_HOSTS` is read at request time on the server (`export const dynamic = "force-dynamic"`), so container and serverless deployments can change it without rebuilding. Invalid entries (schemes, paths, ports, IP literals, `localhost`, `*.local`, malformed wildcards) are ignored. Up to 100 hosts are kept.

Only `https://` URLs on the default port 443 from public domains can pass. `MEDIA_ALLOWED_HOSTS` applies to **direct media links only** — YouTube links play through YouTube's official embed and never touch the allowlist or the inspect endpoint. See [`.env.example`](.env.example) and [docs/SECURITY.md](docs/SECURITY.md).

## How it works

```text
Browser (HomeShell)
  0. classifyMediaInput(input, allowedHosts)       pure classification: YouTube video / direct MP4 / WebM /
                                                   HLS / unsupported; YouTube links render the official
                                                   youtube-nocookie.com embed and fetch title via oEmbed
                                                   from the browser (no server call)
  1. validateMediaUrl(input, allowedHosts)         shared pure check, no network
  2. POST /api/media/inspect { url }               same-origin, JSON, <= 2 KB
       └─ server re-validates allowlist + protocol + port + credentials
       └─ resolves DNS, rejects private/loopback/reserved IPs
       └─ HEAD (or one-byte ranged GET if HEAD is unsupported), no redirects followed blindly
       └─ validates Content-Type, returns metadata only — never media bytes
  3. playbackEngine.load(metadata)
       ├─ MP4 / WebM  → <video src=...>               browser streams directly from the host
       └─ HLS         → native HLS if canPlayType()
                        else import("hls.js") lazily → attachMedia + loadSource
  4. Info slate and toolbar subscribe to engine events (phase, levels, time info, errors)
```

- There is **no media proxy**. The inspect endpoint only returns JSON metadata (`format`, `mimeType`, `sizeBytes`, `acceptsRanges`, canonical URLs).
- YouTube links never reach the server: the browser validates the video ID, clears any direct-media playback, and mounts an `<iframe>` pointing at `https://www.youtube-nocookie.com/embed/<id>`. YouTube's player streams its own media; the app does not extract stream URLs, decipher signatures, or download anything.
- The browser plays the validated post-redirect URL directly. HLS playlists and segments are requested by native HLS or hls.js straight from the media host.
- Switching videos calls `hls.destroy()`, removes every hls.js and `<video>` listener owned by the engine, pauses and detaches the old source, and clears all timers.
- A 30-second watchdog covers manifest loading, metadata waiting, and stalled rebuffering.

### API

`POST /api/media/inspect`

Request:

```http
Content-Type: application/json

{ "url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4" }
```

Success (`200`):

```json
{
  "ok": true,
  "metadata": {
    "requestedUrl": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    "url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    "host": "interactive-examples.mdn.mozilla.net",
    "format": "mp4",
    "mimeType": "video/mp4",
    "sizeBytes": 1128375,
    "acceptsRanges": true
  }
}
```

Failure (`{ "ok": false, "error": { "code, message } }`) with codes such as `INVALID_URL`, `UNSUPPORTED_PROTOCOL`, `UNSAFE_TARGET`, `HOST_NOT_ALLOWED`, `UNSUPPORTED_FORMAT`, `LINK_EXPIRED`, `MEDIA_NOT_FOUND`, `MEDIA_UNAVAILABLE`, `UPSTREAM_TIMEOUT`, `RATE_LIMITED`, `INTERNAL_ERROR`. Responses are `Cache-Control: no-store`.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Production build (Turbopack) |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint 10 with `eslint-config-next` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest run (215 tests, 12 files) |
| `npm run test:watch` | Vitest watch mode |
| `npm run check` | lint → typecheck → unit tests → production build |

## Project structure

```text
.
├── .env.example
├── components.json                  shadcn/ui configuration
├── docs/
│   ├── BROWSER_AND_MEDIA_SUPPORT.md
│   ├── DEPLOYMENT.md
│   ├── IMPLEMENTATION_REPORT.md
│   └── SECURITY.md
├── src/
│   ├── app/
│   │   ├── api/media/inspect/route.ts   POST handler wiring (Node runtime)
│   │   ├── globals.css                  Tailwind v4 tokens + fullscreen CSS
│   │   ├── icon.svg                     favicon / brand mark
│   │   ├── layout.tsx                   fonts, metadata, viewport
│   │   └── page.tsx                     dynamic server entry point
│   ├── components/
│   │   ├── ui/                          shadcn-style Button, Input, Dialog, Switch
│   │   ├── brand-mark.tsx
│   │   ├── home-shell.tsx               client controller (inspect → load → state)
│   │   ├── player-panel.tsx             stage, overlays, toolbar, media slate
│   │   ├── settings-dialog.tsx
│   │   ├── site-footer.tsx
│   │   ├── site-header.tsx
│   │   └── url-console.tsx
│   └── lib/
│       ├── api/inspect-handler.ts       testable request handler (limits, JSON, rate limit)
│       ├── allowed-hosts.ts             env allowlist parsing
│       ├── client-api.ts                browser → inspect endpoint
│       ├── inspect.ts                   server metadata inspection + redirect checks
│       ├── media-errors.ts              error codes and user-facing copy
│       ├── media-format.ts              MIME/extension detection and formatting
│       ├── playback-engine.ts           framework-free playback controller
│       ├── preferences.ts               localStorage preferences
│       ├── rate-limit.ts                fixed-window limiter
│       ├── samples.ts                   demo streams filtered by allowlist
│       ├── ssrf.ts                      public-IP and DNS checks
│       ├── media-input.ts               source classification (YouTube / direct / unsupported)
│       ├── url-validation.ts            shared URL/allowlist validation
│       ├── youtube.ts                   YouTube link parsing + embed URL builder
│       ├── youtube-metadata.ts          official oEmbed title/channel (browser -> youtube.com)
│       └── utils.ts                     cn()
├── next.config.ts                       security headers + Tailwind Turbopack loader
├── vitest.config.mts
└── package.json
```

Most modules have co-located `*.test.ts` files.

## Testing

```bash
npm run lint
npm run typecheck
npm test
npm run build
# or all four:
npm run check
```

Unit tests cover YouTube link parsing and embed URLs (watch, youtu.be, Shorts, Live, embed, timestamps, scheme-less input, rejected playlist/channel pages), source classification (YouTube vs direct MP4/WebM/HLS vs unsupported, labels), official oEmbed metadata fetching (request shape, error/timeout/abort handling, string caps, invalid-ID guard), URL validation, allowlist restrictions, protocol abuse, media-format detection, SSRF/IP classification, metadata inspection (HEAD fallback, redirects, MIME validation, HTTP errors, timeouts), the API request handler (size limits, rate limiting, error mapping), preferences storage, the playback engine (progressive init, codec checks, native HLS, hls.js fallback, quality switching, error mapping, media-error recovery, timeouts, cleanup, clear(), async races), and rate limiting.

Browser verification was performed with Playwright Core driving installed Chrome 159 in headless mode. See [docs/IMPLEMENTATION_REPORT.md](docs/IMPLEMENTATION_REPORT.md) for the matrix and results.

## Demo media

The two demo hosts are filtered through the same allowlist as user input, so samples disappear if you remove them from `MEDIA_ALLOWED_HOSTS`.

| Sample | Host | Notes |
| --- | --- | --- |
| Flower (MP4) | `interactive-examples.mdn.mozilla.net` | MDN CC0 sample, 1.1 MB, 960×540 |
| Flower (WebM) | `interactive-examples.mdn.mozilla.net` | Same clip as WebM |
| Mux test stream (HLS) | `test-streams.mux.dev` | Public multi-rendition HLS test stream (5 levels) |

Replace these with your own media before running a public deployment. Demo availability is controlled by their operators and can change without notice.

## Deployment

Any platform that can run a standard Next.js Node.js server or Node serverless functions works. The essential steps are:

```bash
npm ci
npm run build
npm start          # serves on PORT (default 3000)
```

Set `MEDIA_ALLOWED_HOSTS` to the hosts you trust. Keep `/api/media/inspect` on the **Node.js runtime** (it uses `node:dns/promises` for SSRF checks). For multi-instance/serverless deployments, add rate limiting at the platform or edge layer because the built-in limiter is per process.

Detailed instructions for Node hosting, serverless platforms, reverse proxies, and verification are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentation

- [Security model and deployment hardening](docs/SECURITY.md)
- [Supported browsers and media formats](docs/BROWSER_AND_MEDIA_SUPPORT.md)
- [Deployment guide](docs/DEPLOYMENT.md)
- [Implementation report](docs/IMPLEMENTATION_REPORT.md)

## Scope and known limitations

YouTube links play **only through YouTube's official embedded player** (`youtube-nocookie.com`). YouTube Lite deliberately does **not** extract YouTube stream URLs, decipher signatures, circumvent DRM, proxy or disguise traffic, or download content. Because playback uses YouTube's own player, its controls, quality menu, captions, ads (when YouTube serves them), and availability rules apply.

- A YouTube video can still refuse to play inside the embed when its owner disables embedding, or when it is age-restricted, region-blocked, private, or removed. The app cannot override those restrictions.
- YouTube details shown under the player (title, channel) come from YouTube's official oEmbed endpoint and are best-effort: if oEmbed is unreachable, slow, or returns nothing, the player still works with no title shown. Duration, resolution, and live status are not read from the native `<video>` element in YouTube mode and are shown as `—` / `Auto`.
- YouTube's embed is third-party content loaded only after you press Play on a YouTube link; it may set cookies and collect playback data under Google's policies. See the privacy note in the footer.
- For YouTube links the app's speed, quality, and duration controls are disabled because playback is managed by YouTube's player; fullscreen still expands the whole player card.
- DRM/encrypted HLS (`keySystemError`) is rejected with a clear message.
- Very old Chromium versions below the Next.js 16 baseline are not supported; see the browser support document for the tested matrix.
- Native HLS/progressive playback errors are intentionally opaque in browsers, so a generic blocked/codec/expired message is shown when the cause cannot be identified.
- Hosts that do not send valid media `Content-Type` headers or CORS headers (for hls.js) are rejected or fail with an explanatory error.
- The built-in rate limiter is in-memory and per instance.
- DNS is checked before fetching, but Node's `fetch` resolves again; a determined DNS-rebinding attacker controlling an allowlisted hostname is a residual risk. Only allowlist domains you control.
