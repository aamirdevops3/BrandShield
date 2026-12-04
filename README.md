# BrandShield

Multi-tenant SaaS for clothing-brand IP monitoring and takedown case management.

> **Core principle: AI finds potential infringement. Humans verify it. BrandShield prepares and manages the response.**
> AI matches are leads, not legal conclusions. A Google request can only be approved by an authorised human and is
> never marked "Submitted" unless a person records a confirmed submission.

This repository implements the **MVP vertical slice** described in `requirement.md`: tenant onboarding → brand
profile → protected asset upload → (mock/manual) discovery → explainable matching → human review → case → evidence
vault → Google request package → validation → authorised approval → guided official-form handoff → outcome tracking,
plus dashboards, plan quotas, notifications, reports and a platform admin console.

## Prerequisites

Node.js **24 or newer**, npm 10+. No external database, Redis or object-storage service is required for the MVP.

## Quick start

```bash
npm install
cp .env.example .env        # on Windows: copy .env.example .env
npm run seed                # creates demo data + demo accounts
npm run dev                 # API on :4000, web on :5173 (proxied)
```

Open http://localhost:5173 and sign in with a demo account below.

> Registration requires email verification. This demo does not send real email; the verification message is written to the local outbox. If you create a new account, the onboarding screen provides a **“Verify my email now (demo)”** button that applies the queued link instantly. In production, connect a verified transactional email provider instead.

### Demo accounts (password: `DemoPass123!`)

| Account | Role |
| --- | --- |
| `owner@asterrow.test` | Brand Owner (tenant: Aster & Row) |
| `manager@asterrow.test` | Brand Manager |
| `reviewer@asterrow.test` | Reviewer / Analyst |
| `legal@asterrow.test` | Legal Approver |
| `viewer@asterrow.test` | Read-only Viewer |
| `owner@northloom.test` | Owner of a second, isolated tenant (Northloom) |
| `admin@brandshield.test` | SaaS platform administrator (separate password: `AdminPass123!`) |

Production-style single process: `npm run build && npm start` → http://localhost:4000

### Real discovery (not mock)

**Scan Centre → New scan** defaults to **Live public-page crawl**. Paste public seed URLs (for example a marketplace search results page or a suspect listing) and BrandShield fetches the pages, extracts images, checks `robots.txt`, applies SSRF/rate/size limits and compares against your protected assets. Coverage is limited to those seeds and same-origin links.

For automatic internet-wide search, an organization owner or manager can connect a provider in **Settings → Integrations**: choose SerpAPI, Bing Web Search or Google Programmable Search, paste the API key and save. Credentials are stored encrypted at rest and are never returned by the API. Use **Test connection** to verify before scanning.

Platform operators can also set a default in the server environment before starting:

```bash
# Bing Web Search
SEARCH_PROVIDER=bing
SEARCH_API_KEY=...

# or SerpAPI (Google Lens reverse-image search; also set PUBLIC_BASE_URL). Used as the FALLBACK image search
# after Serper.dev (SERPER_API_KEY) and SearchAPI.io (SEARCHAPI_API_KEY), which are tried first when their keys are set
SEARCH_PROVIDER=serpapi
SEARCH_API_KEY=...

# or Google Programmable Search
SEARCH_PROVIDER=google_cse
SEARCH_API_KEY=...
SEARCH_ENGINE_ID=...
```

A tenant-level integration takes precedence over the platform default. Secrets belong in `.env` or the encrypted integration store — never commit them. Scan Centre shows **Not configured** until a provider is connected. No search-result HTML scraping, CAPTCHA bypass or hidden endpoints are used. See `docs/SETUP.md` §7 for limits, terms and costs.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | API + Vite dev server |
| `npm run build` | Build web app then API |
| `npm start` | Run built API and serve built web app |
| `npm run seed` | Reset and seed the local database + demo images |
| `npm test` | Unit, integration, tenant-isolation and end-to-end API tests |
| `npm run smoke` | Live API checks against a running server |
| `npm run ui:smoke` | Headless browser walkthrough + screenshots (needs a local Chrome/Edge; optional) |
| `npm run typecheck` | TypeScript checks for server and web |

## Documentation

- [docs/SRS.md](docs/SRS.md) — product baseline (copy of the supplied requirement)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture and decision records
- [docs/DATABASE.md](docs/DATABASE.md) — data model and tenant-isolation rules
- [docs/API.md](docs/API.md) — REST API contract
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) — security/privacy threat model
- [docs/LEGAL_GUARDRAILS.md](docs/LEGAL_GUARDRAILS.md) — Google workflow and legal safeguards
- [docs/MILESTONES.md](docs/MILESTONES.md) — milestone plan and current status
- [docs/SETUP.md](docs/SETUP.md) — setup, operations, retention and deployment notes
- [docs/QA.md](docs/QA.md) — test strategy and how to verify key behaviours

## What is real vs mocked (be honest)

| Capability | Status |
| --- | --- |
| Auth, sessions, RBAC, invitations, tenant isolation | Real, implemented and tested |
| Asset upload, MIME/dimension validation, SHA-256, perceptual hashes (`dHash`+`aHash`), thumbnails, versions | Real |
| Discovery — Mock provider | **Demo only.** Generates simulated reposts locally and labels every record `MOCK`. |
| Discovery — Live public-page crawl | Real network crawl of user-supplied seed URLs and same-origin links, with robots.txt checks, rate limits, SSRF protection and image comparison |
| Discovery - Search API | Real internet-wide search when `SEARCH_PROVIDER`/`SEARCH_API_KEY` are configured (Bing, SerpAPI Google Lens or Google CSE). Unavailable and clearly labelled until configured. |
| Discovery — Manual URL provider | Real, SSRF-guarded fetch of a page/image URL supplied by the user |
| Matching | Real perceptual comparison (hash distance + colour/aspect signals), explainable, model-versioned |
| Evidence capture | Real timestamped HTTP snapshot + SHA-256 for public URLs; clearly-labelled mock snapshot for mock URLs; no fabricated screenshots |
| Google submission | **Not automated.** Guided official-form handoff + copyable package only. No CAPTCHA bypass, no private APIs. |
| Email | Outbox adapter only (database table). No real email delivery or verified sending domain is implemented. |
| Payments | Sandbox/mock plan changes only. No real payment provider is integrated. |
| Scans/OCR embeddings | No ML embedding service is configured in the MVP; scoring uses perceptual hashes only and says so. |

## Container deployment

```bash
cp .env.example .env       # set a strong SESSION_SECRET
docker compose build
docker compose run --rm app node server/dist/db/seed.js   # demo/first run only
docker compose up -d
```

Open http://localhost:4000. Named volumes persist the SQLite database and private storage. See `docs/SETUP.md` for backups, monitoring, rollback and the production launch gates.

## Security notes

- Session cookies are `HttpOnly`, `SameSite=Lax`; unsafe requests require a same-origin `Origin` and `X-CSRF` header.
- Passwords use scrypt with per-user salts. Rate limiting protects auth endpoints.
- Every tenant-owned query is scoped by `tenant_id`; files are served only through authenticated, membership-checked
  endpoints or short-lived HMAC-signed URLs.
- Evidence and assets are stored outside the web root; no public bucket access in the MVP.
- See `docs/THREAT_MODEL.md` for residual risks. This is an MVP, not a certified production system.
