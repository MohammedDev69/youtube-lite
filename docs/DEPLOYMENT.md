# Deployment Guide

YouTube Lite is a standard Next.js 16 application. It needs a Node.js runtime for the page and for `POST /api/media/inspect` (the route uses `node:dns/promises` for SSRF protection). It does not need a database, object storage, cron jobs, or authentication.

## 1. Requirements

- Node.js **20.9+** (Node 24 LTS recommended; verified on 24.18)
- npm (use `npm ci` with the included lockfile)
- HTTPS in front of the app (terminate TLS at your platform, load balancer, or reverse proxy)
- Outbound HTTPS (TCP 443) egress from the app for allowlisted media hosts, and DNS resolution

## 2. Environment variables

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `MEDIA_ALLOWED_HOSTS` | Recommended | `interactive-examples.mdn.mozilla.net,test-streams.mux.dev` if unset | Comma-separated exact hosts and `*.wildcard` subdomains. Empty string denies all. Read per request — no rebuild needed to change it. Applies to direct MP4/WebM/HLS links only; YouTube links use the official embed and never need an entry here. |
| `INSPECT_RATE_LIMIT` | No | `30` | Per-bucket requests per window (1–10000). Read at server start. |
| `INSPECT_RATE_WINDOW_MS` | No | `60000` | Window in ms (1000–3600000). Read at server start. |
| `PORT` | No | `3000` | Used by `next start` on Node hosting. Most PaaS platforms set this automatically. |

Example production value:

```dotenv
MEDIA_ALLOWED_HOSTS=media.your-domain.com,*.cdn.your-domain.com
INSPECT_RATE_LIMIT=30
INSPECT_RATE_WINDOW_MS=60000
```

Do not add the demo hosts to a public deployment unless you intend to serve them. Remove any host you do not trust.

For local development, copy `.env.example` to `.env.local` (Next.js loads it automatically). `.env*` files are git-ignored except `.env.example`.

## 3. Generic Node.js host (VPS, PaaS, container)

These are the exact steps for any host that runs a long-lived Node process:

```bash
npm ci
npm run build
npm start
```

- `npm start` runs `next start` and binds to `0.0.0.0:$PORT` (default `3000`).
- Set the environment variables in the platform's dashboard or your process manager before starting.
- Run the process under a supervisor (systemd, PM2, the platform's process manager) and restart on failure.
- Put a TLS-terminating reverse proxy or load balancer in front and enable HTTP→HTTPS redirects and HSTS there.

Minimal process manager example (systemd unit):

```ini
[Unit]
Description=YouTube Lite
After=network.target

[Service]
WorkingDirectory=/srv/youtube-lite
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=MEDIA_ALLOWED_HOSTS=media.your-domain.com,*.cdn.your-domain.com
ExecStart=/usr/bin/npm start
Restart=always
User=youtubelite

[Install]
WantedBy=multi-user.target
```

Example Nginx reverse proxy:

```nginx
server {
    listen 443 ssl http2;
    server_name video.example.com;

    ssl_certificate     /etc/letsencrypt/live/video.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/video.example.com/privkey.pem;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

The app itself already sends CSP (production), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy`. Do not duplicate or weaken them at the proxy.

### Changing configuration later

- `MEDIA_ALLOWED_HOSTS` is evaluated on every request in both `/` and `/api/media/inspect`; changing it in a running Node process's environment is not possible without a restart, but changing it through your platform's env settings only requires a normal restart/redeploy of the process (no code rebuild).
- `INSPECT_RATE_LIMIT` and `INSPECT_RATE_WINDOW_MS` are read at process start.

## 4. Serverless / managed Next.js hosting

The project is provider-neutral. Any platform that supports Next.js App Router route handlers on a Node.js serverless runtime can host it.

Typical managed flow:

1. Import the repository.
2. Framework preset: **Next.js**.
3. Build command: `npm run build` (or the platform default).
4. Start command (if asked): `npm start`.
5. Node version: **20.9+** (24 LTS preferred).
6. Add `MEDIA_ALLOWED_HOSTS` (and optionally the rate-limit variables) to the project's environment settings for **Production** (and Preview if desired).
7. Deploy.

Notes for serverless deployments:

- **Keep `/api/media/inspect` on the Node.js runtime.** `src/app/api/media/inspect/route.ts` exports `runtime = "nodejs"` and `dynamic = "force-dynamic"`. Do not override it to `edge`.
- The page also exports `dynamic = "force-dynamic"` so the allowlist passed to the client reflects the runtime environment rather than values baked in at build time. Do not add `output: "export"` — a static export cannot run the inspect endpoint.
- **Per-instance rate limiting:** serverless functions scale horizontally, so the in-memory limiter only covers each warm instance. Add rate limiting in the platform's firewall/WAF or at a CDN in front of `/api/media/inspect`. The built-in limiter remains as a secondary guard.
- **Function timeout:** metadata checks abort after 8 seconds, so a function timeout of at least 15 seconds is comfortable.
- **Region/egress:** allow outbound HTTPS and DNS. If the platform blocks public egress, media metadata checks fail with `UPSTREAM_UNREACHABLE`.
- **Caching:** do not cache `/api/media/inspect` responses at the CDN; they are already sent with `Cache-Control: no-store`. Static JS/CSS/font chunks under `/_next/static/` are content-hashed and safe to cache.

## 5. Platform / edge rate limiting

The built-in fixed-window limiter is intentionally small and dependency-free. For public deployments, add a rule at your CDN, WAF, or reverse proxy, for example:

- Limit `POST /api/media/inspect` to something like 30–60 requests per minute per IP and a reasonable burst.
- Allow `GET /` and static assets normally.
- Optionally block unexpected `Content-Type` values at the edge as well as in the app.

If your proxy overwrites `X-Forwarded-For` with the real client address, the app's per-client buckets align with the edge buckets. See `clientKey()` in `src/lib/api/inspect-handler.ts` to adapt to a different header.

## 6. Post-deployment verification

Replace `https://video.example.com` with your deployment URL.

1. **Page loads with expected headers:**

   ```bash
   curl -sSI https://video.example.com/
   ```

   Expect `200`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, no `X-Powered-By`, and (in production) a `Content-Security-Policy` header.

2. **Allowlisted host passes:**

   ```bash
   curl -sS -X POST https://video.example.com/api/media/inspect \
     -H 'Content-Type: application/json' \
     -d '{"url":"https://media.your-domain.com/sample.mp4"}'
   ```

   Expect `{"ok":true,"metadata":{...}}` with `format` set to `mp4`, `webm`, or `hls`.

3. **Disallowed host is refused without contacting it:**

   ```bash
   curl -sS -o /dev/null -w "%{http_code}\n" -X POST https://video.example.com/api/media/inspect \
     -H 'Content-Type: application/json' \
     -d '{"url":"https://example.com/video.mp4"}'
   ```

   Expect `403` and error code `HOST_NOT_ALLOWED`.

4. **Protocol abuse is refused:**

   ```bash
   curl -sS -X POST https://video.example.com/api/media/inspect \
     -H 'Content-Type: application/json' \
     -d '{"url":"http://media.your-domain.com/sample.mp4"}'
   ```

   Expect `400` with `UNSUPPORTED_PROTOCOL`.

5. **Open the site in a browser** on a phone and a tablet. Click an enabled demo (if configured), paste an allowed link, verify video plays, speed changes, quality options appear for hls.js HLS, fullscreen works, and a disallowed URL shows **"This host isn't enabled."**

## 7. Scaling and operations

- No sticky sessions are needed.
- No shared state exists between instances; the only state is the page's client-side preferences and the in-memory limiter.
- Logs: the app has no logger. Use platform request logs. The inspect endpoint only performs outbound HEAD/1-byte requests to allowlisted hosts.
- Rollback: redeploy the previous build artifact. Configuration-only changes (allowlist) can be applied by updating env vars and restarting/redeploying without reverting code.
- Dependency updates: update `next`, `react`, `hls.js`, Radix packages, and dev tooling with `npm outdated`; re-run `npm run check` after updating. Vitest 5 requires `@types/node` 22+ (the project uses `^24` to match the tested Node 24 runtime).

## 8. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `This host isn't enabled` for a valid link | Host not in `MEDIA_ALLOWED_HOSTS`, or env var set to an empty value | Add the exact host or wildcard; restart if your platform requires it. Entries with `https://`, paths, ports, or IP literals are ignored by design. |
| `Unsupported format` for a real video | Upstream sends `application/octet-stream`, `binary/octet-stream`, or no `Content-Type` | Configure the media host/CDN to send `video/mp4`, `video/webm`, or an HLS playlist MIME. |
| `Can't reach the media server` / `The media server didn't respond` | DNS failure, egress blocked, upstream timeout (>8 s), or dead host | Check outbound HTTPS/DNS from the host, verify the URL from the server network, try a closer origin. |
| `The stream host blocked playback` on HLS | hls.js reported status 0 while online; usually missing CORS headers on playlists/segments | Enable CORS for your site origin on the HLS host, or use native HLS where supported. Do not proxy media. |
| `This video couldn't be loaded` on MP4 | Expired/private URL, hotlink protection, unsupported codec profile, or wrong MIME | Re-check the link from the server, use H.264/AAC faststart MP4, or a host that permits embedding. |
| `Too many checks at once` | In-memory rate limit hit for the client bucket | Wait for `Retry-After`, configure higher limits if appropriate, and add edge limits that match your traffic. |
| API returns 500 in serverless logs | Runtime is edge or `node:dns/promises` is unavailable | Ensure `/api/media/inspect` uses the Node.js runtime. |
| Demo chips disappeared | Demo hosts removed from the allowlist | Expected: samples are filtered by the enabled hosts. Use your own links. |
| Build fails resolving Google Fonts | Build environment cannot reach Google Fonts while `next/font` downloads fonts | Build with network access, allow `fonts.googleapis.com`/`fonts.gstatic.com` during build, or switch to local font files. Fonts are self-hosted in the final build. |
