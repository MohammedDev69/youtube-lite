# Browser and Media Format Support

## 1. Supported media formats

The server accepts a URL only when the upstream `Content-Type` maps to one of the formats below. The URL extension is used as an early hint and early-reject filter, but the MIME type is authoritative.

| Format | Accepted `Content-Type` values | URL hint | Playback path | Notes |
| --- | --- | --- | --- | --- |
| MP4 | `video/mp4` | `.mp4` | Progressive HTTP via native `<video>` | H.264 video + AAC audio gives the widest support. HEVC/AV1 inside MP4 depends on the browser and OS codecs. |
| WebM | `video/webm` | `.webm` | Progressive HTTP via native `<video>` | VP8/VP9/AV1 video with Vorbis/Opus audio, subject to browser support. |
| HLS | `application/vnd.apple.mpegurl`, `application/x-mpegurl`, `application/mpegurl`, `audio/mpegurl`, `audio/x-mpegurl` | `.m3u8` | Native HLS when `video.canPlayType()` reports support; otherwise hls.js (MSE) | Clear (non-DRM) HLS playlists. Master playlists with multiple variants enable quality selection under hls.js. |

Parameters such as `; codecs="avc1..."` and character sets are stripped and the MIME type is lower-cased before matching.

### Not supported

- Matroska (`.mkv`), QuickTime (`.mov`), AVI, FLV, WMV, MPEG-TS as a top-level file, MP3/audio-only pages, and generic binary downloads.
- DASH/MPD, Smooth Streaming, RTMP, and other non-HTTP streaming protocols.
- DRM / EME-protected streams. A `keySystemError` from hls.js produces the clear message **"This stream is protected"** and playback stops. No DRM circumvention is implemented.
- Servers that return `application/octet-stream`, no `Content-Type`, `text/html`, or other unrecognized MIME types. This is intentional: media MIME validation is part of the security boundary.
- Extracted YouTube stream URLs and YouTube pages other than a single video (playlists, channels, home, search). YouTube video links are supported only through YouTube's official embedded player, described below.

### YouTube links (official embed)

| Link shape | Example | Notes |
| --- | --- | --- |
| Watch | `https://www.youtube.com/watch?v=ID` | Extra parameters (`list`, `index`, `si`) are ignored; `t` / `start` becomes the embed start time. |
| Short link | `https://youtu.be/ID` | `t=90` or `t=1m30s` supported. |
| Shorts / Live | `https://www.youtube.com/shorts/ID`, `/live/ID` | Same video ID rules. |
| Embed | `https://www.youtube.com/embed/ID`, `https://www.youtube-nocookie.com/embed/ID` | Also `/v/ID`. |
| Scheme-less | `youtu.be/ID`, `www.youtube.com/watch?v=ID` | `https://` is assumed. An `http://` YouTube link is upgraded to the HTTPS embed. |

- The video ID must be exactly 11 characters of `[A-Za-z0-9_-]`; anything else (playlists, channels, home page) shows **"That YouTube link isn't a video"**.
- Playback uses `https://www.youtube-nocookie.com/embed/<id>?autoplay=1&playsinline=1&rel=0[&start=N]` in an `<iframe>` with `allowfullscreen`. No API key, no server call, and no YouTube JavaScript is loaded by the app itself.
- The iframe is mounted only after the user presses Play (or a sample/Enter), never on page load.
- Availability follows YouTube's embed rules: videos whose owner disabled embedding, age-restricted, region-blocked, private, or removed videos show YouTube's own "unavailable" message inside the iframe. The app cannot detect or override this without loading YouTube's external IFrame API, which it intentionally does not do.
- **Source classification**: while typing or pasting, the URL console labels the recognized source before Play — `YouTube video`, `Direct MP4`, `Direct WebM`, `HLS playlist`, `Direct media link`, `Host not allowed`, `Not a YouTube video`, or `Unsupported link`. This is a pure browser-side classifier (`src/lib/media-input.ts`); the direct-media inspect API still re-validates on submit.
- **Metadata**: once a YouTube video is recognized, the browser requests YouTube's official oEmbed endpoint (`https://www.youtube.com/oembed`) for the title and channel name and shows them in a slim bar under the player. The request is optional; if it fails or times out (6 s), the player still works with no title bar. Duration, resolution, and playback phase remain YouTube-managed.
- The custom speed/quality/duration controls are disabled for YouTube links because YouTube's player owns them; fullscreen still expands the whole player card (iframe + toolbar + slate).
- Production CSP allows frames only from `https://www.youtube-nocookie.com` and `https://www.youtube.com`.

### URL/extension rules

- `.mp4`, `.webm`, `.m3u8` set the format hint.
- Known unsupported extensions (`.mkv`, `.mov`, `.avi`, `.mp3`, `.html`, `.zip`, etc.) are rejected immediately by shared URL validation with `UNSUPPORTED_FORMAT`.
- Extensionless or signed CDN URLs are allowed if the server confirms a supported MIME type.
- A URL whose extension and MIME disagree is played according to the MIME type (the server's declaration wins).

## 2. Progressive playback (MP4 / WebM)

- The browser receives the validated URL directly; there is **no media proxy** and no copy is made on the server.
- `<video preload="metadata">` is used. The engine calls `load()` and attempts `play()` only after the user explicitly presses Play or a sample/Try again button.
- Byte-range seeking is performed by the browser. The inspect API reports `acceptsRanges` from `Accept-Ranges`; when `HEAD` is rejected (`405`/`501`) it probes with `Range: bytes=0-0` and reports `true` for `206`, `false` for `200`.
- A progressive file should be encoded with `faststart` (the MP4 `moov` atom at the beginning) so playback can begin before the whole file is fetched. Without it, browsers may need extra range requests before showing the first frame.
- If the browser reports `canPlayType(mime) === ""`, the engine stops before touching the `<video>` element and shows `CODEC_UNSUPPORTED`.
- Native playback errors are mapped as follows:
  - `MEDIA_ERR_NETWORK` (2) → `NETWORK_ERROR`
  - `MEDIA_ERR_DECODE` (3) → `CODEC_UNSUPPORTED`
  - `MEDIA_ERR_SRC_NOT_SUPPORTED` (4) → `CODEC_UNSUPPORTED` if `canPlayType` is now empty, otherwise `PLAYBACK_BLOCKED` (expired link, host block/CORS/hotlink protection, or unsupported codec profile)
  - `MEDIA_ERR_ABORTED` (1) is ignored.

### CORS and progressive files

The `<video>` element is loaded without the `crossorigin` attribute, so ordinary progressive playback does **not** need `Access-Control-Allow-Origin` headers. A host can still refuse playback with hotlink protection, Referer/Origin rules, expiry, or by returning the wrong MIME type; in those cases the browser exposes only an opaque media error and the UI shows `PLAYBACK_BLOCKED`.

## 3. HLS playback

### Selecting the playback path

1. If `video.canPlayType("application/vnd.apple.mpegurl")` or `video.canPlayType("application/x-mpegURL")` returns a non-empty string, the engine uses **native HLS**: `video.src = playlistUrl` via `load()`. hls.js is never requested.
2. Otherwise the engine dynamically imports `hls.js`. If `Hls.isSupported()` is true (Media Source Extensions + H.264/AAC baseline support), it creates the instance and loads the manifest.
3. If neither path is available (no native HLS and no usable MSE), playback stops with `HLS_UNSUPPORTED`.
4. If the hls.js chunk itself fails to download (for example, offline), the UI shows `HLS_PLAYBACK_FAILED`.

### hls.js configuration

```ts
{
  enableWorker: true,            // transmux off the main thread when Workers are available
  lowLatencyMode: false,         // regular VOD/live behavior, lighter on low-end devices
  startLevel: -1,                // automatic start-level selection
  capLevelToPlayerSize: dataSaver, // default true: cap Auto quality to player dimensions
  backBufferLength: 30,
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  manifestLoadingTimeOut: 15000,
  manifestLoadingMaxRetry: 1,
  levelLoadingTimeOut: 15000,
  levelLoadingMaxRetry: 2,
  fragLoadingTimeOut: 30000,
  fragLoadingMaxRetry: 2,
}
```

The full hls.js build is loaded as a separate dynamic chunk **only** when fallback is needed. MP4/WebM playback and native HLS never download it.

### Quality selection

- Quality options are built from the levels hls.js reports in `MANIFEST_PARSED`.
- Labels use only declared data:
  - height present → `720p` (duplicate heights get a bitrate suffix such as `1080p · 6.2 Mbps`);
  - no height but bitrate present → `3.5 Mbps` (no resolution is invented);
  - neither → `Level N`.
- `Auto` is the default. With *Data saver for HLS* enabled (default), automatic selection is capped to the player size; disable the preference to let ABR consider all levels.
- Selecting a level sets `hls.nextLevel` for a non-interrupting switch; selecting `Auto` sets `hls.currentLevel = -1` to re-enable ABR.
- The **Resolution** cell in the media slate is read from the video element's actual `videoWidth`/`videoHeight` and updates on `resize`, so it always reflects the frame being rendered — not the highest level advertised.
- **Native HLS** quality is controlled by the browser. When no hls.js levels exist, the quality selector is disabled and displays `Auto`, and the status cell says `HLS via browser`. The player never claims that manual quality choices are available when they are not.

### HLS error mapping (fatal errors)

| hls.js signal | App code |
| --- | --- |
| `manifestIncompatibleCodecsError` | `CODEC_UNSUPPORTED` |
| Network error with response `401`, `403`, `410` | `LINK_EXPIRED` |
| Network error with response `404` | `MEDIA_NOT_FOUND` |
| Network error with other `4xx`/`5xx` | `MEDIA_UNAVAILABLE` |
| Network error with status `0` and `navigator.onLine === false` | `NETWORK_ERROR` |
| Network error with status `0` while online (usually CORS or blocked request) | `CORS_RESTRICTED` |
| `manifestParsingError` | `HLS_PLAYBACK_FAILED` |
| `keySystemError` (DRM) | `DRM_UNSUPPORTED` |
| Other fatal errors | `HLS_PLAYBACK_FAILED` |
| First fatal `MEDIA_ERROR` | One `recoverMediaError()` attempt, status becomes `Buffering`; a second fatal media error fails with `HLS_PLAYBACK_FAILED` |

Non-fatal hls.js errors are left to hls.js's own retry logic.

### CORS and HLS

hls.js fetches manifests and segments with XHR/fetch, so the media host **must** send `Access-Control-Allow-Origin` for the site's origin (or `*`) on the master playlist, every variant playlist, and every segment. Native HLS in Safari/other native implementations does not require CORS headers. The bundled Mux demo host sends `Access-Control-Allow-Origin: *`.

### Subtitles, audio tracks, and live streams

- There is no custom subtitle or audio-track picker. Rendering subtitles/audio tracks uses hls.js/browser defaults and native video controls where available.
- Live HLS playlists can play. When the media duration is `Infinity`, the Duration cell shows **Live** instead of a bogus time. DVR controls are limited to what the browser provides.

## 4. Timeouts and recovery

- A **30-second** watchdog starts with each load, covering the hls.js dynamic import, manifest fetch, and first playable data.
- A `waiting` event during active playback switches the status to `Buffering` and starts the same 30-second stall watchdog. Resuming (`playing`, `canplay`, `loadeddata`) clears it.
- `waiting` while the user has deliberately paused (for example, seeking while paused) is ignored so a paused video is never turned into a timeout error.
- On timeout the engine fails with `PLAYBACK_TIMEOUT`, destroys hls.js, detaches the source, and shows **Try again**.
- Switching sources or unmounting cleanly removes hls.js listeners (`off`), destroys the instance, pauses, removes `src`, calls `load()` on the old `<video>`, removes all engine-owned `<video>` listeners, and clears timers.

## 5. Browser support

### Compatibility measures for tablets

- Native HTML5 controls handle play/pause/seek/volume/captions/fullscreen, which is the most reliable touch experience on Android tablets and older Chromium.
- Custom controls (speed, quality, fullscreen) are at least 44 px tall and use native `<select>` pickers, with no popover/positioning library.
- No animation library, no charting library, no state library, no icon barrel import (Lucide icons are tree-shaken named imports).
- No autoplay on page load.
- `hls.js` is dynamically imported only when HLS fallback is needed, and runs with a Worker when available.
- Data saver caps HLS Auto quality to the player size.
- `playsInline` keeps iOS playback inside the page until the user requests fullscreen.
- The layout is fluid from 320 px upward and tested at 390×844, 800×1280, 1024×768, 1440×900 viewports.

### Verified browsers and viewports

Verification was performed against the production build (`npm run build && npm start`).

| Browser / engine | How tested | Result |
| --- | --- | --- |
| Chrome 159 (Windows, headless via Playwright Core) | Full desktop flow at 1440×900 | **Pass** — MP4, WebM, native HLS, fullscreen enter/exit, speed change, pause status, settings, remembered link, validation/API errors, playback error overlay. |
| Chrome 159 with `canPlayType("…mpegurl")` forced to `""` | Simulates a browser without native HLS to exercise the hls.js path | **Pass** — hls.js chunk loaded on demand, `HLS via hls.js` status, quality options `Auto / 1080p / 720p / 480p / 288p / 184p`; selecting `184p` changed actual video to 320×184, selecting `1080p` changed it to 1920×1080, `Auto` re-enabled ABR. No console errors. |
| Chrome 159 mobile emulation (390×844, DPR 2, touch) | Idle and MP4 playback. Error overlay fit at 390×844. | **Pass** — no horizontal overflow; error overlay and Try again button fit inside the 16:9 stage. |
| Chrome 159 mobile emulation (390×844, DPR 2.75, touch, Android 14 Pixel 8 UA, final prod build after YouTube support) | YouTube watch link with `t=20s`, then MP4 sample, then HLS sample | **Pass** — YouTube: `youtube-nocookie.com` iframe `356×200` (16:9), **2 `videoplayback` responses (HTTP 200) from `*.googlevideo.com`** + playback beacon, oEmbed title/channel bar shown, speed/quality disabled, overflow 0. MP4: `960 × 540`, `Playing | Progressive HTTP`, iframe removed, overflow 0. HLS: `320 × 184`, `Playing | HLS via browser`, overflow 0. 0 console errors, 0 page errors. |
| Chrome 159 tablet viewports (1024×768 and 800×1280) | Idle, MP4 playback, overflow checks | **Pass** — no horizontal overflow; two-column layout at 1024, stacked layout at 800. |
| Chromium 152 (OpenCode in-app browser, Windows) | Manual MP4 and native HLS playback through the UI | **Pass** — MP4 and native HLS played; status showed `HLS via browser` and the hls.js chunk was not requested. |
| Chromium 152 (OpenCode in-app browser, Windows) | YouTube embed on the final production build | **Pass** — a watch link with `t=30s` mounted `youtube-nocookie.com/embed/…&start=30`; network log showed `videoplayback` responses (HTTP 200) from `*.googlevideo.com` and YouTube playback beacons, so the video streamed inside the page. Switching YouTube → MP4 → YouTube cleaned up the native video and iframe correctly; a playlist link showed the "not a video" error without interrupting playback; no console errors. |
| Firefox (current) | Not run in this verification pass | Expected: MP4/WebM according to system codecs; HLS via hls.js (MSE). |
| Safari / iOS Safari (current) | Not run in this verification pass | Expected: native HLS; MP4 (H.264/AAC) native; WebM depends on OS/browser version; older iOS uses `video.webkitEnterFullscreen()` fallback because element fullscreen is unavailable. |
| Android tablets (physical devices) | Not run in this verification pass | Emulated touch viewports pass. Verify on your specific Android/WebView versions; hls.js fallback requires MSE. |
| Very old Chromium | Not run | Next.js 16 and React 19 set a modern baseline; versions older than that baseline are not supported regardless of app-level safeguards. Test your oldest fleet device before deployment. |

### Known browser-specific behavior

- **Native HLS without manual quality:** Safari and newer Chromium builds that report native HLS use the browser's own ABR. The quality selector is intentionally disabled. Recent desktop Chrome versions report `maybe` for HLS and play the demo stream natively; older/non-native browsers use hls.js and get full quality controls.
- **Codec availability:** MP4 with H.264/AAC is the safest common format. HEVC, AV1, and some WebM codecs depend on hardware/OS support; unsupported combinations produce `CODEC_UNSUPPORTED`.
- **Fullscreen fallback:** if `Element.requestFullscreen` is unavailable (older iOS Safari), the fullscreen button calls `video.webkitEnterFullscreen()` when present; otherwise the native fullscreen control inside the video remains available.
- **Autoplay policies:** the engine attempts `play()` only after a user action. If an async metadata check outlives the browser's user-activation window, `play()` can be rejected; this is swallowed and the state settles on `Ready` with native controls visible. It is never reported as a playback error.

## 6. Known limitations

- No DASH, MSS, or DRM.
- No custom subtitle/audio-track menu and no download button.
- YouTube playback depends on YouTube's embed: videos that disallow embedding or are age-restricted, region-blocked, private, or removed show YouTube's own unavailable message inside the iframe. Ads, suggestions, quality, captions, and cookies are controlled by YouTube's player, not by this app; the app's speed/quality/duration controls are disabled for YouTube links.
- No YouTube stream extraction or direct-file conversion is performed; the app only embeds YouTube's official player.
- Native HLS quality cannot be selected from the page.
- A progressive or native HLS failure cannot always be attributed to one exact cause because browsers hide the details; hls.js failures are classified more precisely.
- HLS quality labels reflect the manifest's declared heights. If a manifest omits `RESOLUTION`, the UI shows bitrate or a level number instead of guessing a resolution.
- The media slate's resolution is the current frame size, which can differ from the maximum advertised manifest level while ABR is selecting a lower rendition.
