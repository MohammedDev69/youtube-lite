# Implementation Report

Date: 2026-12-21

## 1. Summary

YouTube Lite is implemented as a deployable Next.js 16 App Router application. Users can paste a YouTube video link and play it on the page through YouTube's official embedded player (`youtube-nocookie.com`), or paste a direct HTTPS media URL, have it validated against a configurable allowlist and SSRF-safe metadata check, and play MP4, WebM, or HLS streams directly in the browser. There is no database, authentication, media proxy, or YouTube stream extraction.

The experience is a dark charcoal, single-page "screening room" with a restrained violet accent, Manrope display/body type, JetBrains Mono metadata labels, a compact source-URL console, a responsive 16:9 player with native controls and a touch-sized custom toolbar, a four-cell media slate, and a footer with privacy, format, and copyright notices.

## 2. Features implemented

### Playback and controls

- Progressive MP4 and WebM playback through native `<video>`.
- HLS playback with the required order: native HLS when `canPlayType()` reports support, otherwise lazily imported hls.js when MSE is supported, otherwise a clear `HLS_UNSUPPORTED` error.
- Dynamic `import("hls.js")` so MP4, WebM, and native HLS never download the hls.js chunk.
- HLS quality options built from manifest levels (`Auto` plus real declared resolutions/bitrates; duplicates disambiguated by bitrate; no invented resolutions).
- One-tap manual quality switching without interrupting playback (`hls.nextLevel`), and `Auto` re-enables ABR (`hls.currentLevel = -1`).
- Data-saver preference that caps automatic HLS quality to the player size and can be changed live on the active hls.js instance.
- Playback speed selector (`0.5×`, `0.75×`, `1×`, `1.25×`, `1.5×`, `2×`).
- Fullscreen button that fullscreens the player card so speed, quality, and the media slate remain visible; falls back to `video.webkitEnterFullscreen()` where element fullscreen is unavailable.
- Native controls for play/pause, seeking, volume, captions, and browser fullscreen.
- No autoplay on page load. A post-click `play()` is attempted; blocked autoplay is treated as `Ready`, not an error.
- Media slate shows format, file size or "Adaptive playlist", actual current frame resolution, duration (or `Live`), playback status, and playback transport (`Progressive HTTP`, `HLS via hls.js`, `HLS via browser`).

### YouTube playback

- Accepts single-video links from `youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/live/`, `/embed/`, `/v/`, `m.youtube.com`, `music.youtube.com`, and `youtube-nocookie.com/embed/`, with or without `https://`. Extra parameters (`list`, `si`, `feature`) are ignored; `t` / `start` (`90`, `90s`, `1m30s`, `1h2m3s`) becomes the embed start time.
- The video ID must be exactly 11 characters of `[A-Za-z0-9_-]`. YouTube pages without a single video (playlists, channels, home, search) produce a specific `YOUTUBE_LINK_UNSUPPORTED` message in the URL console.
- The link is parsed entirely in the browser (`src/lib/youtube.ts`); no request is sent to this site's server and `MEDIA_ALLOWED_HOSTS` is not involved.
- Playback uses `https://www.youtube-nocookie.com/embed/<id>?autoplay=1&playsinline=1&rel=0[&start=N]` in a cross-origin `<iframe allowfullscreen>` mounted only after an explicit Play action. No YouTube JavaScript or API key is loaded by the app.
- Switching from a direct video to YouTube calls the new `engine.clear()` method, which destroys any hls.js instance, pauses the native `<video>`, removes its `src`, clears timers, and resets the engine to idle. Switching back unmounts the iframe and loads the direct source as before.
- The media slate shows `YouTube / Official embed`, `Auto / Chosen by YouTube`, `— / Shown in player`, and `Embedded / YouTube player`; speed, quality, and duration controls are disabled because YouTube's player owns them. Fullscreen still expands the whole player card (iframe + toolbar + slate).
- Re-submitting the same link bumps a nonce key so the iframe reloads cleanly.
- `src/lib/media-input.ts` classifies input into YouTube video, direct MP4/WebM/HLS/media link, empty, or unsupported, and the URL console shows the detected source type (`YouTube video`, `Direct MP4`, `HLS playlist`, `Host not allowed`, `Not a YouTube video`, …) before Play.
- `src/lib/youtube-metadata.ts` requests YouTube's official oEmbed endpoint from the browser and returns a capped title/channel, rendered in a slim bar under the player. Failures (404, network, malformed JSON, timeout, caller abort) return `null` and never block playback; an in-flight request is aborted on switching away.

### Reliability and error handling

- 30-second watchdog for load and rebuffer stalls; any timeout tears down the engine and shows a `Try again` overlay.
- `waiting` while paused (for example, seeking while paused) is ignored.
- One automatic `recoverMediaError()` attempt for a first fatal hls.js media error; a second fatal media error fails cleanly.
- Switching sources unbinds hls.js handlers (`off`), calls `destroy()`, pauses, removes `src`, calls `load()` on the old `<video>`, clears timers, and resets quality state.
- Stale async hls.js imports are discarded if a newer load or destroy happened while the chunk was loading.
- Complete error catalog: invalid/empty URL, protocol abuse, unsafe target, disallowed host, unsupported format, YouTube link that is not a single video, expired/private link (`401/403/410`), not found (`404`), upstream unavailable/timeout/unreachable, invalid request, rate limit, codec unsupported, CORS/stream blocked, network failure, HLS unsupported/failed, DRM protected, playback timeout, and opaque native source failure.
- Form errors stay with the URL console and do not interrupt a video already playing. Playback errors are shown inside the player stage with a retry button.
- Clipboard Paste button with graceful messages when the Clipboard API is unavailable or denied.

### Validation and security

- Shared URL validation used by both browser and server: HTTPS only, port 443 only, no credentials, public-domain syntax, no IP literals or local suffixes, allowlist exact/wildcard matching, URL length cap, whitespace/control-character rejection, known unsupported extensions rejected early.
- `POST /api/media/inspect` with JSON content type, 2 KB body cap, fixed-window rate limit, 8-second timeout, max 3 manually followed redirects, DNS resolution and public-IP checks on every hop, MIME allowlist, and no media bytes ever returned or proxied.
- IPv4 and IPv6 special-range blocking, including IPv4-mapped IPv6, documentation ranges, CGNAT, link-local, loopback, private, multicast, Teredo, and 6to4.
- Production security headers: CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`; `X-Powered-By` disabled.
- Production CSP `frame-src` is limited to `https://www.youtube-nocookie.com` and `https://www.youtube.com`; the embed URL is built only from a pattern-validated 11-character video ID, and the iframe is never rendered on page load.
- YouTube URLs are never fetched by the server, so they add no SSRF surface. `http://` YouTube links are accepted and upgraded to the HTTPS embed; other non-HTTPS input remains rejected.
- `MEDIA_ALLOWED_HOSTS` read at request time; invalid entries ignored; empty value denies all; unset falls back to the two demo hosts.
- Demo chips are filtered through the same allowlist and disappear when their hosts are removed.

### Preferences and privacy

- Settings dialog with:
  - **Data saver for HLS** (default on);
  - **Remember my last link** (default off);
  - read-only **Enabled media hosts** list visible to the user.
- Preferences persist in `localStorage` under two clearly named keys; corrupt/blocked storage is handled silently; turning off "Remember my last link" clears it.
- No cookies, analytics, ads, trackers, service workers, or third-party scripts of our own. The only third-party content is YouTube's official embed, loaded in an iframe only after the user presses Play on a YouTube link; it may set cookies and collect playback data under Google's policies. The footer discloses this.

### UI/UX

- Header: brand mark + "YouTube Lite", minimal icon-only settings button with accessible name.
- Hero: editorial three-line statement, concise explanation, no dashboard cards or stock illustrations.
- Source console: labeled URL field, Paste button, full-width primary Play button, status/error live region, demo chips with format badges.
- Player: 16:9 stage, idle state, loading overlay, non-blocking buffering pill, media-error overlay with retry, native controls, toolbar, and 2×2 (mobile) / 1×4 (desktop) media slate.
- Footer: privacy notice, supported formats, copyright + non-affiliation statement, and an authorization reminder.
- Responsive from 320 px upward; no horizontal overflow at 390×844, 800×1280, 1024×768, or 1440×900.
- Reduced-motion support: animations/transitions effectively disabled; smooth scroll switches to instant.
- Focus-visible rings on all interactive controls; touch targets ≥ 44 px for primary actions, selects, fullscreen, settings, and paste.

## 3. Architecture and key decisions

| Decision | Reason |
| --- | --- |
| One inspect endpoint instead of client-only validation | Enforces the allowlist, MIME validation, DNS/public-IP SSRF checks, redirect re-validation, timeout, and rate limiting on a trusted boundary. |
| Metadata only; no media proxy | Meets the no-proxy/SSRF/privacy requirements and keeps bandwidth off the app host. The browser streams directly from the media host. |
| Framework-free playback engine (`src/lib/playback-engine.ts`) | Keeps React limited to rendering/state, makes initialization, errors, timeouts, cleanup, and races unit-testable without a DOM. |
| Dynamic hls.js import | Keeps the initial bundle free of ~580 KB (decoded) of HLS code unless fallback is actually required. Verified in the browser: no HLS chunk on idle, MP4, WebM, or native HLS. |
| Native `<video controls>` plus a custom toolbar | Best touch reliability on Android tablets/older Chromium and less custom JS than reimplementing play/pause/seek/volume/captions/fullscreen. |
| Server page is `force-dynamic` | Runtime `MEDIA_ALLOWED_HOSTS` changes reach the client without a rebuild. |
| Node.js runtime for the inspect route | Uses `node:dns/promises` for real DNS resolution checks. |
| `useSyncExternalStore` for the optional remembered link | Hydration-safe localStorage read without a setState-in-effect pass. |
| Radix Dialog + Switch only through shadcn-style source components | Accessible focus trapping/switch semantics with minimal surface area; no Select/Popover library, native `<select>` used in the toolbar. |
| Unset vs empty `MEDIA_ALLOWED_HOSTS` | Unset gives working demo defaults; an explicit empty value lets operators deny all hosts. |
| No PWA/service worker/offline cache | Avoids stale allowlists and unnecessary background work on low-end devices. |
| Official YouTube embed instead of stream extraction | Playback stays inside the site with just a link, without violating YouTube's terms or shipping fragile signature/URL extraction. No API key, no server call, no YouTube script in the app bundle; the iframe is the only third-party frame allowed by CSP. |

### Request flow

0. `HomeShell` tries `parseYouTubeUrl(input)` first. If it is a YouTube video link, the engine is cleared, the slate switches to YouTube mode, the canonical link is optionally remembered, and the official `youtube-nocookie.com` embed is rendered. If it is a YouTube page without a single video, `YOUTUBE_LINK_UNSUPPORTED` is shown. Otherwise the direct-media flow runs.
1. `page.tsx` reads `getMediaPolicy()` and filters demo samples.
2. `HomeShell` validates the input locally with shared `validateMediaUrl`.
3. `requestMediaInspection()` calls `POST /api/media/inspect`.
4. `inspectMediaUrl()` validates again, checks DNS, follows allowed redirects manually, makes a HEAD or ranged GET request, validates MIME, and returns metadata.
5. `HomeShell` re-checks the final URL against the allowlist, updates the slate, unmounts any YouTube iframe, and calls `engine.load()`.
6. The engine picks progressive, native HLS, or hls.js and drives phase/quality/time/error callbacks.

## 4. Files created

No pre-existing project files were present (empty workspace apart from directory metadata). The project uses npm; no lockfile existed before `npm install`.

**Root and configuration**

- `package.json`, `package-lock.json` (generated), `.gitignore`, `.env.example`
- `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.mts`, `components.json`
- `README.md`
- `docs/SECURITY.md`, `docs/BROWSER_AND_MEDIA_SUPPORT.md`, `docs/DEPLOYMENT.md`, `docs/IMPLEMENTATION_REPORT.md`

**App**

- `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `src/app/icon.svg`
- `src/app/api/media/inspect/route.ts`

**Components**

- `src/components/home-shell.tsx`, `url-console.tsx`, `player-panel.tsx`, `settings-dialog.tsx`, `site-header.tsx`, `site-footer.tsx`, `brand-mark.tsx`
- `src/components/ui/button.tsx`, `input.tsx`, `dialog.tsx`, `switch.tsx`

**Libraries**

- `src/lib/allowed-hosts.ts`, `samples.ts`, `url-validation.ts`, `media-format.ts`, `media-errors.ts`, `client-api.ts`, `preferences.ts`, `utils.ts`
- `src/lib/ssrf.ts`, `inspect.ts`, `rate-limit.ts`, `playback-engine.ts`, `youtube.ts`, `media-input.ts`, `youtube-metadata.ts`
- `src/lib/api/inspect-handler.ts`

**Tests**

- `src/lib/youtube.test.ts`
- `src/lib/youtube-metadata.test.ts`
- `src/lib/media-input.test.ts`
- `src/lib/url-validation.test.ts`
- `src/lib/allowed-hosts.test.ts`
- `src/lib/media-format.test.ts`
- `src/lib/ssrf.test.ts`
- `src/lib/inspect.test.ts`
- `src/lib/api/inspect-handler.test.ts`
- `src/lib/rate-limit.test.ts`
- `src/lib/playback-engine.test.ts`
- `src/lib/preferences.test.ts`

## 5. Verification results

All commands were run from the project root on Windows with Node 24.18.0 and npm 12.2.2.

| Check | Command | Result |
| --- | --- | --- |
| Lint | `npm run lint` | **Pass** — 0 errors, 0 warnings (ESLint 10.17.0, `eslint-config-next` 16.5.3) |
| Typecheck | `npm run typecheck` | **Pass** — `tsc --noEmit` |
| Unit tests | `npm test` | **Pass** — 12 files, **215 tests**, 0 failed (Vitest 5.1.2) |
| Production build | `npm run build` | **Pass** — Next.js 16.5.3 (Turbopack), compiled and typechecked; routes: `ƒ /`, `ƒ /api/media/inspect`, `○ /_not-found`, `○ /icon.svg` |
| Combined gate | `npm run check` | **Pass** — exit 0 (lint → typecheck → tests → build) |

### Unit test coverage by area

| Area | Tests | What is covered |
| --- | --- | --- |
| YouTube links | 50 | watch / youtu.be / Shorts / Live / embed / v links, extra params, mobile + music + nocookie hosts, scheme-less input, `t`/`start` timestamps (`90`, `90s`, `1m30s`, `1h2m3s`), canonical URL, rejected playlist/channel/home/short-ID/credential/port/ftp links, non-YouTube input left to the direct validator, embed URL building |
| Source classification | 20 | Empty input, YouTube links (watch/youtu.be/shorts/live), rejected YouTube pages, YouTube classified before the allowlist, direct MP4/WebM/HLS/extensionless links, canonical URL + hostname, unsupported cases (host, format, protocol, SSRF, malformed), displayed labels |
| YouTube oEmbed metadata | 8 | Official endpoint + encoded watch URL + headers + signal, error status → null, network failure → null, malformed JSON / missing title → null, invalid video IDs make no request, title/author caps, caller abort → null, 6 s timeout → null |
| URL validation and allowlists | 13 | Supported schemes/extensions, ports, credentials, IP literals, local suffixes, wildcards, suffix lookalikes, malformed input, size limits, dangerous protocols, allowlist-before-format ordering |
| Env allowlist + samples | 6 | Unset vs empty env, normalization/deduplication, invalid entries, 100-host cap, sample filtering |
| SSRF classification | 7 | Public/private IPv4, CGNAT, loopback, metadata/link-local, documentation, multicast/reserved, IPv6 special ranges, IPv4-mapped IPv6, DNS answer mixing, DNS failure |
| Media formats | 10 | MIME normalization, all accepted MIME types, rejected MIME types, path extensions, range/content-length header parsing, duration/size/bitrate/resolution formatting without invented values |
| Server metadata inspection | 30 | MP4/WebM/HLS metadata, HEAD fallback with a one-byte ranged GET and body cancellation, MIME rejection, 401/403/410/404/429/5xx mapping, timeout abort, host allowlist before DNS, private DNS blocking, redirect allow/deny/downgrade/limit/location-missing cases, extensionless CDN URLs |
| Inspect handler API | 18 | 405/415/413/400/200/403/410/502/504/500 mapping, actual vs declared body size, malformed JSON, rate limit headers, per-client buckets, window recovery, no internal leak in errors |
| Rate limiter | 5 | Allow/deny boundary, reset, independent buckets, Retry-After rounding, memory cap pruning |
| Playback engine | 43 | Quality label building, progressive init/events, codec preflight, blocked autoplay handling, native error mapping, ignore aborted, native HLS vs hls.js fallback, config, quality switching validation, data-saver live/next-load, unsupported/import failures, late import races, fatal HLS error table, offline vs CORS, one-time media recovery, cleanup/listener counts, destroy, `clear()` (stops source, returns to idle, ignores stale events and late imports, engine stays usable), timeouts, paused-seek waiting guard, source switching, stale events |
| Preferences | 5 | Defaults, round-trip, corrupt/partial data, remembered link lifecycle, blocked storage |

### Browser verification

Tooling: `playwright-core` (installed temporarily with `--no-save --no-package-lock`; not a project dependency) driving installed **Chrome 159.0.8154.112** headless against `npm start` on the final production build. The temporary E2E scripts live outside the repository and are not required to build, test, or run the app.

| Scenario | Evidence | Result |
| --- | --- | --- |
| Desktop idle 1440×900 | Full-page screenshot reviewed; no console errors; overflow 0 | Pass |
| MP4 sample | Playing at 960×540, duration 0:05, 1.1 MB, "Progressive HTTP" | Pass |
| Speed selector | `1.5` selected → `video.playbackRate === 1.5` | Pass |
| Pause state | Native pause → `PLAYBACK / Paused / Playback on hold` | Pass |
| WebM sample | Playing at 960×540, 541 KB, "Progressive HTTP" | Pass |
| Native HLS | Chrome 159 reports `canPlayType("application/vnd.apple.mpegurl") === "maybe"`; stream played at 320×184 for 10:34; status "HLS via browser"; quality selector disabled at Auto; **hls.js chunk not requested** | Pass |
| Forced hls.js fallback | Overrode `canPlayType` for mpegurl to `""`; HLS chunk loaded on demand; played at 1280×720; status "HLS via hls.js"; options `Auto, 1080p, 720p, 480p, 288p, 184p` | Pass |
| Manual quality switching | Selecting `184p` → actual video 320×184 and value `0`; selecting `1080p` → actual video 1920×1080 and value `4`; selecting `Auto` → value `auto` and hls.js ABR re-enabled | Pass |
| Fullscreen | Clicking Fullscreen made `section.player-shell` the fullscreen element, showed "Exit fullscreen"; scripted exit succeeded | Pass |
| Settings dialog | Opened, displayed both switches and both enabled hosts; toggling Data saver changed `aria-checked`; enabling Remember my last link persisted the MP4 URL; reload pre-filled the field | Pass |
| Form/API errors | Empty → EMPTY_URL copy; `javascript:` and `http://` → UNSUPPORTED_PROTOCOL copy; evil host → HOST_NOT_ALLOWED; `.mkv` → UNSUPPORTED_FORMAT; real 404 on an allowed host → MEDIA_NOT_FOUND | Pass |
| Playback error overlay | Mocked inspect metadata pointed at a missing MP4; native error showed "This video couldn't be loaded" overlay, slate Error, and a visible "Try again" button | Pass |
| Mobile emulation 390×844 DPR 2 touch | Idle and MP4 playback; horizontal overflow 0 in both states; error overlay fits exactly inside the 356×200 stage (`scrollHeight = clientHeight = 200`, button inside stage) | Pass |
| Tablet 1024×768 | Two-column hero/console, no overflow, MP4 plays; slate and footer reachable by vertical scroll | Pass |
| Tablet portrait 800×1280 | Stacked layout, console capped at 576 px, hero 752 px, no overflow | Pass |
| In-app Chromium 152 | Manual MP4 and native HLS playback via the real browser UI; no console errors | Pass |
| YouTube watch link (in-app Chromium 152, final prod build) | Submitted `https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=30s` → iframe `src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1&playsinline=1&rel=0&start=30"`, slate `YouTube / Official embed · Auto / Chosen by YouTube · — / Shown in player · Embedded / YouTube player`, speed/quality disabled, fullscreen enabled; network log showed the frame at `www.youtube-nocookie.com` plus **10 `videoplayback` responses (HTTP 200) from `*.googlevideo.com`** and YouTube playback/watchtime beacons, confirming the video actually streamed inside the page; no console errors | Pass |
| YouTube → direct MP4 → YouTube switching (final prod build) | YouTube → MP4 sample: iframe removed, MP4 played (`960 × 540`, `Playing | Progressive HTTP`). MP4 → `youtu.be/aqz-KE-bpKQ` (scheme-less): iframe mounted, native `<video>` paused with `src` attribute removed, `controls=false`, input normalized to `https://www.youtube.com/watch?v=aqz-KE-bpKQ` | Pass |
| Invalid YouTube link (final prod build) | `https://www.youtube.com/playlist?list=…` → "That YouTube link isn't a video…" shown in the URL console while the playing iframe stayed mounted | Pass |
| Source labels (final prod build, in-app Chromium 152) | Typing `watch?v=…` → `YouTube video`; `flower.mp4` → `Direct MP4`; `x36xhzz.m3u8` → `HLS playlist`; playlist URL → `Not a YouTube video`; `example.com/clip.mp4` → `Host not allowed` | Pass |
| oEmbed metadata (final prod build) | Submitting `watch?v=aqz-KE-bpKQ&t=15s` showed the title "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film" and channel `BLENDER` under the player; metadata bar removed when switching to a direct video | Pass |
| Real playback per source in one pass (final prod build, in-app Chromium 152) | YouTube (iframe + `videoplayback` 200s) → MP4 sample (`960 × 540`, `Playing | Progressive HTTP`) → HLS sample (`Playing | HLS via browser`, 10:34 duration, advancing playhead) | Pass |
| Mobile-sized screen (Chrome 159 headless via Playwright Core, 390×844, Android 14 Pixel 8 UA, touch, DPR 2.75, final prod build) | Idle overflow 0; YouTube iframe `356×200` (16:9), `youtube-nocookie.com` frame loaded, **2 `videoplayback` responses (HTTP 200) from `*.googlevideo.com`** + playback beacon, oEmbed title/channel shown, speed/quality disabled, overflow 0; MP4 sample `960 × 540` playing, iframe removed, overflow 0; HLS sample playing via browser HLS at `320 × 184`, overflow 0; 0 console errors, 0 page errors, 0 failed app requests | Pass |
| Lighthouse (in-app browser, final prod build after YouTube support) | Accessibility **100**, Best Practices **100**, SEO **100**, 0 failures. An earlier run scored Accessibility 96 due to low-contrast muted text at partial opacity; secondary text was moved to full muted-foreground tokens, after which all three categories scored 100. | Pass |

### API smoke checks (final production server)

- `POST` valid MP4 → `200` with metadata; valid HLS → `200` with `format: "hls"`.
- Disallowed host → `403 HOST_NOT_ALLOWED` (no DNS lookup or fetch).
- `javascript:` and `http://` → `400 UNSUPPORTED_PROTOCOL`.
- Private IP literal and embedded credentials → `400 UNSAFE_TARGET`.
- `.mkv` path → `415 UNSUPPORTED_FORMAT`.
- Missing media on an allowed host → `404 MEDIA_NOT_FOUND`.
- Malformed JSON → `400 INVALID_REQUEST`; wrong content type → `415`; oversized body → `413`.
- 31 requests from the same forwarded-IP bucket: first 30 processed, 31st → `429`.
- Page headers confirmed: CSP (including `frame-src https://www.youtube-nocookie.com https://www.youtube.com`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`; no `X-Powered-By`.

### Bundle observation

Initial page load (Playwright response bodies, decoded bytes, before HTTP compression): 7 JS chunks totaling **~593 KB**, fonts **~65 KB**, CSS **~37 KB** (~695 KB total). The hls.js fallback chunk is **~582 KB decoded** and loaded only when HLS fallback is needed. YouTube support adds only the small `youtube.ts`, `media-input.ts`, and `youtube-metadata.ts` modules to the app bundle; YouTube's player assets load from `youtube-nocookie.com` only after a YouTube link is played. Hosting platforms normally serve these with Brotli/gzip. This is a Next.js/React baseline plus the small app surface; there is no animation, chart, state, or UI-kit library.

## 6. Known limitations

- YouTube links play only through YouTube's official embedded player; the app does not extract stream URLs, decipher signatures, or download YouTube videos. Videos whose owner disabled embedding, or that are age-restricted, region-blocked, private, or removed, show YouTube's own "unavailable" message inside the iframe; the app does not load YouTube's external IFrame API, so it cannot detect or override those cases.
- For YouTube links, speed, quality, and duration are controlled by YouTube's player (the app's controls are disabled). YouTube may show ads, suggestions, or its own branding, and the embed may set cookies or collect playback data under Google's policies; the footer discloses this.
- The YouTube embed is iframe-based, so features that depend on reading playback state from the native `<video>` element (frame resolution, buffering phase, playback errors) are intentionally not shown for YouTube links.
- HLS quality selection is available only when hls.js is active. Native HLS (Safari and newer Chromium builds reporting native support) stays on browser-managed `Auto`; the selector is disabled and labeled truthfully.
- DRM/encrypted HLS is not supported (`DRM_UNSUPPORTED`).
- Progressive and native HLS failures are opaque in browsers; when the cause cannot be identified, the app shows a combined expired/blocked/codec message rather than guessing.
- No custom subtitle/audio-track menu; native controls and hls.js defaults apply.
- Firefox, Safari/iOS, and physical Android tablets were not run in this pass. The behavior is designed for them, and the browser support document states what is verified vs expected. Very old Chromium below the Next.js 16 baseline is not supported. The YouTube embed was verified in desktop Chromium 152 and in Chrome 159 at a 390×844 mobile viewport (Android UA/touch emulation); physical Android tablets and iOS/Safari were not run in this pass.
- The inspect rate limiter is per process and the client key relies on forwarded headers; add edge/WAF rate limiting for public multi-instance deployments.
- DNS rebinding TOCTOU is a residual SSRF risk inherent to resolving and then calling `fetch`; only allowlist domains you trust and add egress restrictions in high-assurance environments.
- CSP uses `'unsafe-inline'` for scripts/styles due to Next.js/React inline output; a nonce-based CSP is a future hardening option.
- Hosts must send valid media `Content-Type` headers; hosts that serve MP4 as `application/octet-stream` are rejected by design. HLS hosts used with hls.js must send CORS headers.
- The footer/README state that demo streams are controlled by their operators and should be replaced in a public deployment.
- `playwright-core` was used only for verification and is not listed in `package.json`; there is no committed browser E2E suite. Unit tests cover the engine and validation logic, while the browser checks confirm real playback in Chrome 159 and Chromium 152.

## 7. Deployment quick reference

```bash
npm ci
npm run build
MEDIA_ALLOWED_HOSTS=media.your-domain.com,*.cdn.your-domain.com npm start
```

- Keep `/api/media/inspect` on Node.js.
- Add edge/WAF rate limiting for multi-instance/serverless hosting.
- See [DEPLOYMENT.md](DEPLOYMENT.md) for Node, serverless, reverse-proxy, verification, and troubleshooting steps.
- See [SECURITY.md](SECURITY.md) for the threat model, residual risks, and go-live checklist.
