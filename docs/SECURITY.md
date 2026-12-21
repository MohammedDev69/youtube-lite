# Security Documentation

This document describes the security model of YouTube Lite, what is enforced in code, and what the operator must still do when deploying it.

## 1. Scope and design principles

YouTube Lite has no database, no authentication, no user accounts, and no media proxy. Its attack surface is intentionally small:

1. The public page and its static assets.
2. One JSON endpoint, `POST /api/media/inspect`, which validates a URL and returns metadata.
3. The user's browser, which streams media directly from the chosen media host.
4. YouTube's official embedded player (`https://www.youtube-nocookie.com/embed/<id>`), framed only after the user submits a YouTube video link. YouTube links are parsed in the browser and are never sent to this site's server.

Two principles drive the design:

- **The server never fetches arbitrary user URLs.** It only sends `HEAD` (or a one-byte ranged `GET`) to hosts on an operator-controlled allowlist whose DNS answers are public.
- **The server never proxies media.** No request or response body from a media host is ever streamed back to the client. The endpoint returns a small, fixed-shape JSON object.

Out of scope by policy: stream extraction, signature deciphering, DRM circumvention, traffic proxying or disguising, and automated downloading. YouTube links are supported only through YouTube's own embedded player; no YouTube stream URLs are extracted or proxied.

## 2. Threat model and implemented controls

| Threat | Control | Where |
| --- | --- | --- |
| `javascript:`, `data:`, `file:`, `blob:`, `http:` and other schemes | Protocol must be exactly `https:`; dangerous schemes are rejected before any parsing side effects or network calls | `src/lib/url-validation.ts` |
| SSRF to loopback, private networks, cloud metadata (`169.254.169.254`), link-local, CGNAT, multicast, reserved ranges | Allowlist first, then hostname syntax check, then DNS resolution of **every** A/AAAA answer; any non-public answer rejects the whole hostname | `src/lib/url-validation.ts`, `src/lib/ssrf.ts`, `src/lib/inspect.ts` |
| SSRF via URL tricks (credentials, custom ports, IPv6 brackets, IPv4-mapped IPv6, decimal/octal IPv4, trailing dots) | Credentials rejected; only default port 443; IP literals rejected; URL normalized through the WHATWG `URL` parser; IPv4-mapped IPv6 judged by the embedded IPv4 address | `src/lib/url-validation.ts`, `src/lib/ssrf.ts` |
| Open redirect / redirect-based SSRF | `fetch` uses `redirect: "manual"`; at most 3 redirects; **each hop** is re-validated against the allowlist, protocol, port, public hostname rules, and DNS public-IP checks | `src/lib/inspect.ts` |
| Unrestricted proxy | No route accepts a media URL to fetch and relay. The inspect endpoint discards any response body immediately (`response.body.cancel()`); HEAD fallback asks for `Range: bytes=0-0` | `src/lib/inspect.ts` |
| Resource exhaustion via the inspect endpoint | POST + `application/json` only; 2 KB body limit enforced by header and actual byte count; 8-second total timeout; max 3 redirects; in-memory rate limit (default 30 requests/minute per client bucket) | `src/lib/api/inspect-handler.ts`, `src/lib/inspect.ts`, `src/app/api/media/inspect/route.ts` |
| MIME spoofing / HTML injection through media links | Only `video/mp4`, `video/webm`, and HLS playlist MIME types are accepted. Media bytes are never served from this origin | `src/lib/media-format.ts`, `src/lib/inspect.ts` |
| XSS through URL, error, or metadata strings | React escapes all rendered values; URLs are assigned only to `<video>`/hls.js after validation; no `dangerouslySetInnerHTML`, no `eval`, no inline user HTML | Components and `src/lib/playback-engine.ts` |
| Clickjacking | `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'` | `next.config.ts` |
| MIME sniffing | `X-Content-Type-Options: nosniff` on all routes and API responses | `next.config.ts`, `src/lib/api/inspect-handler.ts` |
| Referrer leakage | `Referrer-Policy: strict-origin-when-cross-origin` | `next.config.ts` |
| Unwanted device permissions | `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()` | `next.config.ts` |
| Cross-window attacks | `Cross-Origin-Opener-Policy: same-origin` | `next.config.ts` |
| Script injection / data exfiltration via injected scripts | Production CSP restricts scripts/styles/images/fonts/media/connections/frames/workers; see the CSP note below | `next.config.ts` |
| Third-party frame abuse | Only YouTube's embed origins are allowed in `frame-src`; the iframe URL is built from an 11-character video ID matched against a strict pattern, never from raw input; the frame is mounted only on an explicit user Play action | `next.config.ts`, `src/lib/youtube.ts`, `src/components/player-panel.tsx` |
| Error-message information leaks | API errors return only a code and generic user-facing message. Internal exception details, IP addresses, and upstream URLs (other than the validated final media URL) are not returned | `src/lib/media-errors.ts`, `src/lib/api/inspect-handler.ts` |
| Secret exposure | No server secrets are needed or read beyond the public allowlist and rate-limit settings. There are no analytics keys, tokens, or `.env` files in the repository | `.gitignore`, `.env.example` |
| Resource leaks on the client | hls.js instances are unbound and destroyed on switch/unmount; all engine-owned `<video>` listeners and timers are removed | `src/lib/playback-engine.ts` |

### 2.1 URL validation rules

A URL passes only when all of these are true:

1. Input is non-empty and at most 2048 characters, with no literal whitespace or control characters.
2. It parses with the WHATWG `URL` parser.
3. Scheme is exactly `https:`.
4. Effective port is 443 (the parser normalizes `:443` away, so any remaining non-empty port is rejected).
5. No username or password is present.
6. Hostname is a public-looking domain name:
   - at least two labels, each 1–63 characters of `[a-z0-9-]` without leading/trailing hyphens;
   - not an IPv4/IPv6 literal (including IPv6 bracket form);
   - not `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.home.arpa`, `*.lan`, or `*.localdomain`;
   - numeric-only TLD rejected.
7. Hostname matches the configured allowlist:
   - exact entry `media.example.com` matches only that host;
   - wildcard `*.example.com` matches subdomains only, never `example.com` itself or lookalikes such as `example.com.evil.net`.
8. The last path extension is not on the early-reject list of known non-supported media/document types (`mkv`, `mov`, `avi`, `html`, `zip`, etc.). Unknown or missing extensions are permitted so the server MIME check can decide.

Fragments are removed from the canonical URL. Query strings are preserved (they often carry signed-URL tokens).

The client uses the same validation for instant feedback, but **the server always repeats every check** and never trusts client-side validation.

### 2.2 Public IP classification

`isPublicIp()` treats the following as non-public (rejected):

- IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.88.99.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`, and malformed or leading-zero octets.
- IPv6: everything outside global unicast `2000::/3` (so `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, etc. are rejected), documentation `2001:db8::/32` and `3fff::/20`, Teredo `2001::/32`, 6to4 `2002::/16`, and malformed addresses.
- IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is unwrapped and judged by the IPv4 rules. A hostname resolving to any blocked address is rejected as a whole.

### 2.3 Redirect handling

`inspectMediaUrl()` does not use automatic redirect following:

- `fetch(..., { redirect: "manual" })` is used.
- A `Location` header is resolved against the current URL.
- The new URL must pass the same allowlist, protocol, port, credential, and hostname checks.
- DNS is resolved and checked again for the new host.
- At most **3** redirects are followed; a fourth redirect fails.
- Redirects without `Location` are treated as `MEDIA_UNAVAILABLE`.
- `http://` redirect targets fail as `UNSUPPORTED_PROTOCOL`; redirects to IP literals or hosts resolving privately fail as `UNSAFE_TARGET` or `UPSTREAM_UNREACHABLE`.

### 2.4 Metadata inspection behavior

- Total timeout for the entire check (DNS + redirects + fallback): **8 seconds** (`AbortController`).
- Method: `HEAD`. If the upstream answers `405` or `501`, the check retries with `GET` and `Range: bytes=0-0` + `Accept-Encoding: identity`.
- Every received body is cancelled immediately and never read or forwarded. For a compliant server, the fallback transfers at most one byte; for a non-compliant server that ignores `Range`, the connection is cancelled as soon as headers arrive.
- Accepted response MIME types (parameters such as `; codecs=...` stripped, lower-cased):
  - `video/mp4` → `mp4`
  - `video/webm` → `webm`
  - `application/vnd.apple.mpegurl`, `application/x-mpegurl`, `application/mpegurl`, `audio/mpegurl`, `audio/x-mpegurl` → `hls`
- The MIME type is authoritative; a mismatched extension does not change the playback mode. Missing or unrecognized MIME types are rejected as `UNSUPPORTED_FORMAT`.
- `Content-Length` is parsed only as a non-negative safe integer and is reported as `null` for HLS (where it would describe the playlist, not the video).
- Upstream HTTP mapping:
  - `401`, `403`, `410` → `LINK_EXPIRED`
  - `404` → `MEDIA_NOT_FOUND`
  - `504` → `UPSTREAM_TIMEOUT`
  - `408`, `429`, `5xx`, other `4xx` → `MEDIA_UNAVAILABLE` (or `UPSTREAM_TIMEOUT` for 504)
  - timeout/abort → `UPSTREAM_TIMEOUT`
  - DNS/network failure → `UPSTREAM_UNREACHABLE`
- Success responses are limited to the fields shown in the README; no upstream headers are echoed except normalized MIME, length, range advertisement, and the validated canonical URLs.

### 2.5 Request handler and rate limiting

`src/lib/api/inspect-handler.ts` enforces:

- `POST` only (other methods receive `405` and `Allow: POST`).
- `Content-Type` must be `application/json` (parameters allowed); otherwise `415`.
- `Content-Length` greater than 2048 bytes → `413`, and the actual UTF-8 byte length is checked again after reading.
- Invalid JSON, non-object JSON, or a missing/non-string `url` → `400`.
- A fixed-window limiter keyed by the first `X-Forwarded-For` entry, else `X-Real-IP`, else `"anonymous"`. Over the limit → `429` with `Retry-After` and `X-RateLimit-Remaining: 0`.
- Unexpected exceptions → `500 INTERNAL_ERROR` with no internal details.
- Every response carries `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

The limiter is an in-memory `Map` with a hard cap on tracked buckets so an attacker cannot grow memory without bound. It is **per server process**. See section 5.

### 2.6 Browser security

- **No inline user content**: all values are rendered through React text nodes. There is no HTML injection sink.
- **Media URLs**: the `<video>` element receives either the validated final media URL or an MSE `blob:` URL created by hls.js. It never receives raw user input.
- **Fullscreen**: only the player card (or the video element on older iOS) is fullscreened, on a direct user action.
- **Clipboard**: the Paste button uses `navigator.clipboard.readText()` only in a secure context and only after a user click; failures show a clear message and fall back to manual pasting.
- **Local storage**: only two keys, both optional and readable/writable only from this origin:
  - `youtube-lite:preferences:v1` — boolean preferences;
  - `youtube-lite:last-link:v1` — present only when the user enables "Remember my last link"; cleared when disabled.
  - Corrupt JSON or blocked storage never throws into the UI.
- **No analytics, ads, trackers, service workers, or third-party scripts of our own.** Fonts are self-hosted by `next/font`. The only third-party content is YouTube's official embed, loaded in a cross-origin iframe only after the user presses Play on a YouTube link; it may set cookies and collect playback data under Google's policies.
- **YouTube metadata (oEmbed)**: after a valid 11-character video ID is parsed, the browser may request `https://www.youtube.com/oembed?url=…&format=json` directly (not through this site's server) to display the video title and channel. The response is parsed as JSON; only `title` (capped at 200 chars) and `author_name` (capped at 100 chars) are kept and rendered as React text nodes. A failure, timeout, or missing title never blocks playback. An in-flight request is aborted when the user loads another source or leaves the page.
- **No autoplay on page load.** Playback only starts after an explicit user action (Play button, sample chip, native play, or Try again). If the browser blocks programmatic `play()` after the async metadata check, the engine treats it as "Ready" rather than an error, and native controls remain available.

#### Content Security Policy

In production builds the app sends:

```text
default-src 'self';
script-src 'self' 'unsafe-inline';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self' data:;
media-src 'self' https: blob:;
connect-src 'self' https:;
frame-src https://www.youtube-nocookie.com https://www.youtube.com;
worker-src 'self' blob:;
frame-ancestors 'none';
base-uri 'self';
form-action 'self';
object-src 'none';
upgrade-insecure-requests
```

Notes:

- `'unsafe-inline'` is required by Next.js App Router inline hydration scripts and inline style attributes produced by React/Radix. This CSP still blocks third-party script origins, framing, plugins, base-tag hijacking, and form exfiltration. A nonce-based CSP would require middleware and dynamic rendering of every response; it is a reasonable future hardening step.
- `media-src https:` and `connect-src https:` are broad because any allowlisted media host may be chosen at runtime. The allowlist is enforced by the app and the inspect API; the CSP is not the domain allowlist. `blob:` is needed for hls.js MediaSource and worker usage.
- `frame-src` allows only YouTube's privacy-enhanced embed host (`www.youtube-nocookie.com`) and `www.youtube.com`. Everything else remains blocked from framing, and the page itself still cannot be framed by others (`frame-ancestors 'none'`, `X-Frame-Options: DENY`).
- Development builds do not send CSP because HMR/eval would be blocked.
- `Strict-Transport-Security` is intentionally left to the hosting provider or reverse proxy (it is not sent on localhost during production-mode testing). Enable HSTS at your TLS terminator.

## 3. Data flow and privacy

1. The page server receives a request and renders the shell with the current public allowlist. No cookies or tracking identifiers are set by the app.
2. On Play, the browser sends the URL to the same-origin inspect endpoint. The server contacts the media host with a `HEAD` (or ranged `GET`) request and sees general request metadata. Standard server/host access logs may record IP addresses and timestamps; that is a deployment choice.
3. Playback requests go **directly from the browser to the media host**. The media host can see the user's IP address, user agent, and any tokens in the URL, exactly as if the user opened the media URL directly.
4. The inspect endpoint never sees or relays media bytes. No media is stored, transcoded, or cached by YouTube Lite.
5. For a **YouTube link**, no request is made to this site's server at all: the browser parses the video ID locally, loads YouTube's embedded player from `www.youtube-nocookie.com` inside the player, and separately contacts `www.youtube.com/oembed` for the title/channel. From that point Google/YouTube can see the user's IP address and set cookies or collect playback data under its own policies; the app does not control or receive that data.

If you deploy this publicly, update the footer or add a privacy notice that matches your own logging and hosting practices.

## 4. Operator responsibilities

- **Curate the allowlist.** Only add hosts you operate or trust. A wildcard such as `*.example.com` delegates trust to every subdomain.
- **Use HTTPS everywhere.** Terminate TLS with HSTS at your proxy or platform. All allowlisted media must also be HTTPS.
- **Keep the Node runtime.** The inspect route relies on `node:dns/promises`; do not move it to an edge-only runtime without replacing the DNS/public-IP checks.
- **Add edge rate limiting** for multi-instance deployments. The built-in limiter is a per-process safety net, not a distributed rate limiter.
- **Consider egress controls.** For high-assurance environments, restrict outbound traffic from the app to TCP 443 and, if possible, to expected media-host IP ranges. This mitigates DNS rebinding and unrelated SSRF classes beyond the app-level checks.
- **Do not add a generic proxy route** to "fix" CORS or hotlink errors. CORS is the media host's access-control decision. The correct response is an explanatory error or choosing a host that permits embedding.
- **Rotate signed URLs** as you would any bearer credential. If "Remember my last link" is enabled by a user, that URL is stored in their browser's local storage. Do not put long-lived secrets in media URLs.
- **Monitor dependencies** (`npm audit`, Dependabot/Renovate) and rebuild when Next.js or hls.js releases security fixes.
- **Do not remove the allowlist or SSRF checks** when changing the inspect handler. The handler has dedicated tests for these boundaries.

## 5. Known limitations and residual risks

| Topic | Detail | Mitigation / guidance |
| --- | --- | --- |
| DNS rebinding (TOCTOU) | The server resolves a hostname to verify public IPs, then calls `fetch()`, which resolves again. A hostname controlled by an attacker with a very short TTL could return a public IP to the check and a private IP to the fetch. | Only allowlist domains you control; add platform egress firewall rules; resolve-and-pin via a custom dispatcher if your threat model requires stronger guarantees. |
| In-memory rate limit | Each server process keeps its own counters; serverless instances multiply the effective limit. | Add rate limiting at the CDN/WAF/reverse proxy; configure `INSPECT_RATE_LIMIT` and `INSPECT_RATE_WINDOW_MS` as a secondary guard. |
| Forwarded-header spoofing | `X-Forwarded-For` is trusted for bucket selection so the app works behind proxies. A client talking directly to the app can spoof it to change buckets. | Run behind a proxy that overwrites forwarded headers, or adjust `clientKey()` to your topology. |
| CSP `'unsafe-inline'` in `script-src` | Required for Next.js inline hydration scripts without nonce plumbing. It weakens CSP's XSS defense-in-depth. | Keep React escaping, add nonce-based CSP with middleware if you need stronger protection. |
| Allowlisted host is malicious | The server only performs HEAD/1-byte requests, but a trusted host could serve misleading MIME types or content. | Only allowlist trusted hosts; playback remains sandboxed in the browser's media stack. |
| MIME check is header-based | The inspect endpoint trusts the upstream `Content-Type`. A server can claim `video/mp4` for non-video content; playback then fails safely (`PLAYBACK_BLOCKED`/decode error). | No media bytes are executed or relayed. |
| Opaque native media errors | For progressive/native HLS playback, browsers do not expose whether a failure was CORS, hotlink protection, expiry, or a codec issue. | The UI gives an honest combined message; HLS.js failures are classified more precisely (HTTP status, codec, DRM, CORS/network). |
| HLS with CORS | hls.js needs CORS on the manifest, variant playlists, and segments. Native HLS does not. | Choose CORS-enabled hosts; failures show `CORS_RESTRICTED` when hls.js reports status 0. |
| DRM / encrypted streams | EME key-system errors are reported as `DRM_UNSUPPORTED`. No DRM is circumvented. | Use clear, unencrypted streams that you are authorized to distribute. |
| YouTube embed is third-party content | Playback, ads, cookies, quality, and availability (embedding disabled, age/region restrictions, private/removed videos) are controlled by YouTube, not by this app. | Disclose the embed in your privacy notice (the default footer does); do not claim the site sets no third-party cookies when YouTube playback is used. |
| Very old browsers | Next.js 16 targets modern evergreen engines; features degrade on older Chromium. | See the browser support document; test on the fleet you care about. |
| Public endpoint abuse | Anyone can call the inspect endpoint for allowlisted hosts (bounded by rate limit and 8 s timeout). | Front with a WAF/CDN rate limit and monitor traffic. |

## 6. Security checklist before going live

- [ ] `MEDIA_ALLOWED_HOSTS` lists only hosts you operate or are authorized to use; demo hosts removed.
- [ ] TLS enabled with HSTS at the proxy/platform.
- [ ] Edge/WAF rate limiting enabled for `/api/media/inspect` (in addition to the in-memory limiter).
- [ ] `/api/media/inspect` runs on the Node.js runtime.
- [ ] Outbound egress restricted if your environment supports it.
- [ ] Security headers verified on `/` and `/api/media/inspect` (CSP in production, `nosniff`, `X-Frame-Options: DENY`).
- [ ] `npm run check` passes on the release commit.
- [ ] No `.env` or secrets committed.
- [ ] Privacy notice/footer matches your logging and hosting setup.

## 7. Reporting

Report suspected vulnerabilities privately to the repository owner or maintainer rather than opening a public issue with exploit details. Include the affected version, reproduction steps, and impact.
