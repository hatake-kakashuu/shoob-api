# Shoob Image Proxy API

Lightweight ESM Node.js image/media middleman API built to run on **Vercel Serverless Functions** as well as standalone Node / Docker / VPS.

Downloads the remote image into an in-memory `Buffer`, holds it briefly (configurable TTL, default `60s`) before automatically deleting it from memory, and streams it straight back to the client with proper `Content-Type` headers.

## Endpoints

- `GET /load?url=<image_url>` — Download into memory buffer and display inline
- `GET /load?url=<image_url>&download=1` — Force file download
- `GET /?url=<image_url>&proxy=true|false` — Same handler at root path
- `GET /images/cards/...` — Shortcut that prepends `CDN` (default `https://cdn.shoob.gg`)
- `GET /health` — Health check & in-memory buffer cache stats JSON

### Examples (Vercel)

```text
https://<your-app>.vercel.app/load?url=https://cdn.shoob.gg/images/cards/3/6a0f62bfa36e3d3da3cbcb2608451925a422f26f748be5adc339bb46d05f3dff.png
https://<your-app>.vercel.app/load?url=https://cdn.shoob.gg/images/cards/3/6a0f62bfa36e3d3da3cbcb2608451925a422f26f748be5adc339bb46d05f3dff.png&download=1
https://<your-app>.vercel.app/images/cards/3/6a0f62bfa36e3d3da3cbcb2608451925a422f26f748be5adc339bb46d05f3dff.png
```

## Deploy to Vercel

1. Push this repo to GitHub.
2. Import the repo in [Vercel](https://vercel.com/new) (no build command needed; `vercel.json` handles routing automatically).
3. Optional environment variables:
   - `CACHE_TTL_MS` (default `60000` — auto-deletes buffered image from memory after 60s)
   - `CACHE_MAX_ITEMS` (default `50`)
   - `CACHE_MAX_BYTES` (default `52428800` — 50 MB)
   - `CDN` (default `https://cdn.shoob.gg`)
   - `ALLOWED_HOSTS` (optional comma-separated host allowlist, e.g. `cdn.shoob.gg`)
   - `DEFAULT_PROXY` (default `true` — required on Vercel because `cdn.shoob.gg` returns `403` to direct AWS IPs)
   - `PROXY_TIMEOUT_MS` (default `5000` — per-proxy timeout so dead proxies fail fast)
   - `SCAN_CONCURRENCY` (default `120` — parallel proxy scan workers)

## Run Locally

```bash
npm install
npm start
```

## Other Hosting Options

- **Docker:** `docker build -t shoob-api . && docker run -d -p 6767:6767 shoob-api`
- **VPS (PM2):** `pm2 start server.js --name shoob-api`
