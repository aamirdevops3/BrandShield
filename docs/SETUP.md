# Setup, operations and deployment

## 1. Prerequisites

- Node.js **24 or newer** (local development was verified on Node 26).
- npm 10+.
- No database or Redis service is required for the MVP.
- Optional: Docker for the containerized build.

## 2. Local quick start

```bash
npm install
cp .env.example .env      # Windows: copy .env.example .env
npm run seed              # DESTRUCTIVE reset of local DB + demo storage
npm run dev               # API :4000 and Vite :5173
```

Open http://localhost:5173. The Vite dev server proxies `/api` to the API.

> If `sharp` fails to load after install, run `npm rebuild sharp` (or `npm install-scripts approve sharp esbuild` on npm versions that require script approval).

Demo accounts are printed by the seed. Password `DemoPass123!`:

- `owner@asterrow.test` — Brand Owner (Aster & Row)
- `manager@asterrow.test` — Brand Manager
- `reviewer@asterrow.test` — Reviewer/Analyst
- `legal@asterrow.test` — Legal Approver
- `viewer@asterrow.test` — Read-only Viewer
- `owner@northloom.test` — Second isolated tenant
- `admin@brandshield.test` — Platform admin (`AdminPass123!`)

## 3. Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Enables demo links/behavior when not `production`; Secure cookies + HSTS in production |
| `PORT` | `4000` | API port |
| `APP_ORIGIN` | `http://localhost:5173` | Used in links (verification, invitations, workspace URLs) |
| `DATABASE_URL` | _(empty)_ | Postgres connection string (production, for example Neon). When empty, an embedded Postgres (PGlite) is used |
| `DB_PATH` | `./data/brandshield.db` | Local PGlite data lives in a `pglite` folder next to this path; `:memory:` supported |
| `STORAGE_DIR` | `./storage` | Private object root (relative to process cwd) |
| `SESSION_SECRET` | insecure dev default | Session/download HMAC secret; production refuses to start with the demo default or a secret under 32 characters |
| `SESSION_TTL_DAYS` | `7` | Session lifetime |
| `MOCK_DISCOVERY` | `true` | Demo-only local simulator; always labelled MOCK. Disable it in production if you do not want demo scans. |
| `EMAIL_ADAPTER` | `outbox` | Only `outbox` is implemented; no real email is sent |
| `ENABLE_OUTBOUND_FETCH` | `true` | Allows live crawl, search-result page fetches, manual inspection and evidence capture, all with SSRF guards |
| `ENABLE_LIVE_DISCOVERY` | `true` | Enables live crawl/search providers (requires outbound fetch) |
| `CRAWL_DEFAULT_PAGES` | `5` | Default page budget for a crawl/search scan |
| `CRAWL_MAX_PAGES` | `12` | Hard cap on pages per live scan |
| `SEARCH_PROVIDER` | `none` | `bing`, `serpapi`, `google_cse` or `none` for internet-wide search discovery |
| `SERPER_API_KEY` | _(empty)_ | Serper.dev key (2,500 free queries, no card). When set, Serper.dev is the **first** image search for every scan |
| `SEARCHAPI_API_KEY` | _(empty)_ | SearchAPI.io key. Tried after Serper.dev (or first if no Serper key) |
| `LENS_PROVIDER_COOLDOWN_MINUTES` | `60` | How long a provider is skipped after it reports its quota exhausted or rejects its key |
| `SEARCH_API_KEY` | — | Search provider API key |
| `SEARCH_ENGINE_ID` | — | Google Programmable Search engine ID |
| `SEARCH_MARKET` | `en-GB` | Bing market hint |
| `SEARCH_RESULT_LIMIT` | `10` | Results requested per search query (provider caps apply) |
| `SERVE_WEB` | `true` | Serves `web/dist` from the API process in production-style runs |

Paths are relative to the process working directory. Running via workspace scripts sets cwd to `server/`; the Docker image runs from `/app` and uses `/app/data` and `/app/storage`.

## 4. Database and storage

- Schema migrations run automatically at startup (`schema_migrations`).
- The seed script **deletes** the local database and storage, then creates demo data.
- Never run `npm run seed` against an environment containing real data.
- Files are stored under `tenants/<tenantId>/…`. Keep the storage directory private and outside any static web root.
- To reset the demo: stop the API, run `npm run seed`, restart.

## 5. Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | API + web dev server |
| `npm run dev:server` / `npm run dev:web` | Run one side |
| `npm run build` | Type-check/build web, compile API |
| `npm start` | Run compiled API and serve `web/dist` |
| `npm run seed` | Destructive demo reset |
| `npm test` | Vitest unit/integration/end-to-end suite |
| `npm run typecheck` | Server + web TypeScript checks |
| `node scripts/smoke.mjs` | Live API/browser-asset smoke checks against a running server |

## 6. Docker

```bash
cp .env.example .env
docker compose build
docker compose run --rm app node server/dist/db/seed.js   # first run only
docker compose up -d
```

Open http://localhost:4000. Named volumes persist `/app/data` and `/app/storage`. Change `SESSION_SECRET` in `.env` before exposing the service. Put a TLS-terminating reverse proxy in front of it; the app expects `X-Forwarded-*` (Express `trust proxy` is enabled) and sets HSTS in production.

The image uses `node:24-alpine`. It runs as the non-root `node` user. The build includes the TS sources' compiled output only (tests excluded); `web/dist` is served by the API.

## 7. Live discovery: crawling and search APIs

### Live public-page crawl (no API key)

The scan composer accepts up to five public seed URLs and a page budget. The crawler fetches HTML pages, extracts candidate product images, downloads and compares them, and follows same-origin links from the seeds. It checks `robots.txt`, rate-limits per host, caps response sizes, blocks private/internal addresses and never attempts logins, CAPTCHAs or paywalls. Coverage is limited to those seeds and links.

This is useful when you already know where the copies are (for example a marketplace search results page, a suspect listing, or a competitor's collection page). It is **not** an internet-wide search.

### Search API discovery (internet-wide, requires credentials)

Automatic searching needs a licensed search API; scraping search-engine HTML is deliberately not implemented.

**Recommended: configure it inside the app.** Sign in as an owner or manager → **Settings → Integrations** → choose a provider, paste the API key, save, then use **Test connection**. Each organization can use its own key. Keys are encrypted at rest with an AES-256-GCM key derived from `SESSION_SECRET`, are never returned by the API, and are excluded from logs.

Platform operators may instead set a default for all organizations in the server environment:

| Provider | Variables | Notes |
| --- | --- | --- |
| Bing Web Search | `SEARCH_PROVIDER=bing`, `SEARCH_API_KEY` | Azure Bing Search resource key; check current pricing/terms and market coverage |
| SerpAPI | `SEARCH_PROVIDER=serpapi`, `SEARCH_API_KEY`, `PUBLIC_BASE_URL` | Google Lens reverse-image search via SerpAPI. `PUBLIC_BASE_URL` must be a public HTTPS URL that reaches this server so SerpAPI can fetch the protected asset image. Check current pricing, terms and quota |
| Serper.dev | `SERPER_API_KEY`, `PUBLIC_BASE_URL` | Google Lens via `POST https://google.serper.dev/lens` with the image URL. First in the chain. Needs `PUBLIC_BASE_URL` like every image provider |
| SearchAPI.io | `SEARCHAPI_API_KEY`, `PUBLIC_BASE_URL` | Google Lens via `GET /api/v1/search?engine=google_lens` (one call per asset, visual + exact matches). Second in the chain |
| Google Programmable Search | `SEARCH_PROVIDER=google_cse`, `SEARCH_API_KEY`, `SEARCH_ENGINE_ID` | Programmable Search JSON API quota/pricing applies |

A tenant-level integration overrides the platform default. After changing environment credentials, restart the API. After changing in-app credentials, no restart is needed.

**Image search order.** For every asset BrandShield tries Serper.dev, then SearchAPI.io, then SerpAPI (saved in Settings → Integrations or `SEARCH_PROVIDER=serpapi`), using only the providers that have a key. A provider that reports its quota exhausted or rejects its key is skipped for `LENS_PROVIDER_COOLDOWN_MINUTES`; any other failure just moves that asset to the next provider. All of them send a short-lived link to the image, so `PUBLIC_BASE_URL` must be set.

**SerpAPI uses Google Lens reverse-image search.** BrandShield signs a short-lived URL for each selected protected asset and sends that image to SerpAPI's `google_lens` engine. No text query is generated for SerpAPI, and no search-result HTML is scraped. For this to work, `PUBLIC_BASE_URL` must be a public HTTPS URL that reaches this server (for example a Cloudflare Tunnel). The tunnel must be running when a scan runs. `LENS_MAX_RESULTS` caps retained visual matches, and the scan's result limit/page budget caps how many are inspected. If SerpAPI is saved but `PUBLIC_BASE_URL` is missing, Scan Centre marks search discovery as **not ready** and explains the requirement.

The scan generates up to three brand/product/SKU queries (or uses your overrides), fetches result pages, extracts images and compares them. Raw image filenames are cleaned into product queries rather than searched verbatim. Search ranking, regional coverage and quotas are the provider's. Results must still be human-reviewed.

### Limits and compliance

- Page budget: `CRAWL_MAX_PAGES` (default 12), hard deadline 60 seconds per synchronous scan.
- Image downloads are capped at 10 MB each; stored copies are normalised to WebP (max 1600 px) so scans do not exhaust storage.
- All live fetches use the SSRF guard, bot user-agent, per-host delay, robots.txt policy and response-size/time caps.
- A scan can complete with zero matches if every image is below the 45/100 discovery threshold. The scan detail shows pages fetched, images inspected, robots skips and errors.
- Live scans are currently synchronous. Production should move them to a queue and expose progress.

## 8. Backups and restore

SQLite + local storage:

1. Stop writes (maintenance window) or use SQLite's online backup mechanism:
   `sqlite3 data/brandshield.db ".backup 'backup/brandshield-YYYYMMDD.db'"`
2. Snapshot `storage/` with a filesystem snapshot or object-store sync while writes are quiesced.
3. Store backup + storage snapshot together; checksums should match the same point in time.
4. Restore by stopping the API, restoring both DB and storage, running startup (migrations apply), then verifying `/api/health` and a sample case manifest hash.

There is **no automated backup job in this repository**. Do not treat the local filesystem as durable.

## 9. Monitoring and operations

- `GET /api/health` returns DB ping, environment, mock flag, outbound-fetch flag, scheduler status and timestamp.
- On startup, any scans left in `queued`/`running` are marked `failed` with an explicit restart message. This prevents stuck progress records after a crash. Single-instance MVP only; a queued production deployment must use job-level leases.
- Logs are JSON lines (request ID, method, path without query, status, duration; errors with stack).
- Auth failures and abuse intake are rate-limited. General API rate limiting is not implemented.
- Scheduler runs in-process every 60 seconds; it executes due **mock** schedules and records failures in audit + `next_run_at` (one-day backoff).
- The email outbox can be inspected in the database; `queued` does not mean delivered.
- Watch disk usage manually: no storage quota alarm exists beyond plan checks at upload time.

## 10. Rollback

1. Keep the previous build artifact/image tag and a pre-deploy DB backup.
2. Migrations are forward-only; to roll back code that depends on a new migration, restore the matching DB backup.
3. Re-deploy the previous image/build, restore `storage/` if new files were written, verify health and sample records.
4. Document any data written by the newer version before rollback.

## 11. Production launch gates (not satisfied by this MVP)

- [ ] PostgreSQL + managed backups, encryption at rest, RLS/repository enforcement reviewed.
- [ ] Private S3-compatible bucket with SSE, lifecycle, AV/malware scanning, signed URLs.
- [ ] Durable queue/job system with retries, idempotency and monitoring.
- [ ] Verified transactional email domain and delivery webhooks.
- [ ] Payment provider with merchant/tax/currency eligibility and webhook verification.
- [ ] Secrets manager; rotate session/download signing secret; no insecure defaults.
- [ ] TLS, WAF/rate limits, security headers at the edge, pen test and dependency review.
- [ ] Retention/deletion/legal hold implemented and reviewed by counsel.
- [ ] Licensed discovery provider, model evaluation set, cost controls and coverage disclosure.
- [ ] Accessible UX audit and load test.
- [ ] Incident response, abuse/suspension process, customer support access policy.
- [ ] Counsel review of legal workflows and market-specific requirements.

## 12. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `Cannot find module 'sharp'` | Install scripts blocked; rebuild/approve sharp for the platform |
| `node:sqlite` not found | Node too old; use Node 24+ |
| API starts but web is 404 | Run `npm run build` with `SERVE_WEB=true`, or use the Vite dev server |
| Login cookie not persisted behind a proxy | Use HTTPS in production and verify proxy headers; `Secure` cookies require HTTPS |
| Uploads fail with 413 | File exceeds 15 MB image/10 MB document limits or proxy limit |
| Scan fails with SSRF error | URL resolves to a private/internal address, uses an unsupported port, or outbound fetch is disabled |
| Email not received | Expected: outbox adapter only; inspect the `email_outbox` table |
| `npm run seed` seemingly did nothing | It prints account details; verify cwd and that the API was stopped to release the DB |

