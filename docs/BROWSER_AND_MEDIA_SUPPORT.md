# Browser and media support

## Source matrix

| Submitted source | Recognized as | Independent playback? | Notes |
| --- | --- | --- | --- |
| Direct MP4 / M4V / MOV (HTTP, allowlisted host) | `mp4` | Yes | Native `<video>` progressive playback; seeking uses byte ranges when the host supports them. MIME must be video/mp4 or video/quicktime and verified by the server. |
| Direct WebM | `webm` | Yes | Native `<video>`; depends on the browser supporting the file's codecs (VP8/VP9/AV1 + Opus/Vorbis). |
| HLS (`*.m3u8`) | `hls` | Yes | Safari/iOS native HLS; other browsers via lazily imported `hls.js` when MSE is available. Quality options come only from real manifest levels. |
| MPEG-DASH (`*.mpd`) | `dash` | Yes, where MSE is available | Loaded via `dash.js`; quality options come from real video representations. If `dash.js`/MSE is unavailable, a clear unsupported error is shown. |
| Mux (e.g. `https://stream.mux.com/<playbackId>`) | `authorized_hosted`, provider `mux` | Yes, if inspection succeeds | Converted to the documented `.m3u8`/`.mp4` URL, then inspected. Allowed only if the provider host is in the server allowlist. Thumbnail is taken from `image.mux.com`. |
| Cloudflare Stream (`https://customer-<code>.cloudflarestream.com/<uid>`) | `authorized_hosted`, provider `cloudflare_stream` | Yes, if inspection succeeds | Converted to `/<uid>/manifest/video.m3u8`, then inspected. |
| S3-compatible / R2 public URLs under configured base URLs | `authorized_hosted`, provider `s3` / `r2` | Yes, if inspection succeeds | Only URLs matching `S3_PUBLIC_BASE_URL` / `R2_PUBLIC_BASE_URL` (https) and the allowlist are treated as hosted sources. |
| Uploaded MP4/MOV/M4V/WebM/MKV | `UPLOAD`, served as HLS | Yes, after processing | FFmpeg creates 360p–1080p renditions (source permitting) + master playlist + poster; optional single-rendition DASH. Original is deleted afterward unless `KEEP_SOURCE=true`. Optional WebVTT subtitle track. |
| YouTube watch/`youtu.be`/Shorts/Live/embed video links | `youtube` | **No — metadata only** | Title/channel/thumbnail come from the official YouTube Data API (when `YOUTUBE_API_KEY` is set) or official oEmbed. No iframe, no embed, no stream extraction, no playback. Channel/playlist/other YouTube pages are rejected (`YOUTUBE_LINK_UNSUPPORTED`). |
| Everything else | rejected | No | `HOST_NOT_ALLOWED`, `UNSUPPORTED_PROTOCOL`, `INVALID_URL`, `UNSAFE_TARGET`, `UNSUPPORTED_FORMAT`, etc. |

Clarification: "independent playback" means the media is streamed by the browser directly from the verified host/CDN, or by this platform's own HLS/DASH routes for uploads. The platform does not proxy third-party video bytes (progressive/HLS/DASH segments load from the original host; only JSON inspection happens on the server).

## Player implementation

- `src/lib/playback-engine.ts` is framework-free: it owns the `<video>` element, chooses native progressive / native HLS / hls.js / dash.js, reports phase (`idle, loading, ready, playing, paused, buffering, ended, error`), real quality levels, time info, and maps failures to shared error codes and copy. It destroys hls.js/dash.js instances and listeners on unload/reload.
- `src/components/player-panel.tsx` uses **Media Chrome** React controls (`media-controller`, `media-control-bar`, play/time/seek/mute/volume/rate/pip/captions/fullscreen) with a custom accessible `<select>` for quality. A stats slate shows format, current resolution, duration, and playback status, and an overlay shows honest error copy with a Retry button.
- hls.js and dash.js are loaded only when a source of that type is played (dynamic imports).
- Data saver preference caps automatic HLS quality; quality stays manually selectable. Preferences (`dataSaver`, `rememberLink`) are stored in `localStorage` (`youtube-lite:preferences:v1`).

## Browser expectations

- Modern evergreen Chrome/Edge/Firefox/Safari (desktop + Android/iOS). Media Source Extensions (MSE) are required for hls.js and dash.js; without MSE, only native HLS (Safari) and progressive sources work.
- H.264/AAC playback depends on the browser/OS codecs. HLS/DASH cross-origin playback requires the media host to send permissive CORS headers; if not, hls.js/dash.js report a network error and the UI explains it.
- DRM-protected streams are not supported and are reported as errors.
- Mobile layout: single-column home page, touch-sized controls (≥ 40 px targets), 16:9 player, no horizontal overflow (verified by Playwright at a Pixel 7 viewport).

## Upload formats

Accepted containers: `.mp4`, `.mov`, `.m4v` (ISO-BMFF), `.webm`, `.mkv` (EBML/Matroska). Actual stream codecs can be anything FFmpeg/FFprobe decodes; output is always H.264 (libx264, yuv420p) + AAC in HLS segments, with audio omitted for silent inputs. Duration limit defaults to 2 hours; size limit defaults to 2 GiB.

## Verification scope

- Unit tests (Vitest) cover shared URL/SSRF/inspection/playback logic.
- API tests cover controller HTTP behavior with fake services, and a real FFmpeg/FFprobe integration test generates a sample MP4, probes it, transcodes HLS (master + media playlist + segments), a poster, and a DASH manifest using the bundled binaries.
- Playwright E2E runs the production web build in desktop Chrome and an emulated Pixel 7 viewport with mocked API responses; it checks layout overflow, the resolve flow into the player page, metadata-only YouTube state, processing state, and upload rejection UI.
- No live YouTube API call or real S3/R2/Docker deployment was exercised in the development environment. See `docs/IMPLEMENTATION_REPORT.md` for exact commands/results.
