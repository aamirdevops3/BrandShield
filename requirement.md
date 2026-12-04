**BRANDSHIELD**

Clothing Brand Protection Platform

Requirements Specification — **as built** (current state of the project)

Version 2.0 | 26 November 2026 | Supersedes the v1.1 planning blueprint (preserved unchanged in `docs/SRS.md`)

| **Document field** | **Value** |
| --- | --- |
| Product type | Web application for clothing-brand IP monitoring and takedown case management. The database is multi-tenant; the shipped configuration runs in **single-company mode** (one company workspace). |
| Configured company | BABYBOO FASHION (set by `COMPANY_NAME`) |
| Primary users | The company's brand-protection team: administrators and standard users |
| Primary purpose | Discover suspected unauthorized use of the brand's product images, organize evidence, and prepare lawful takedown requests that an authorized human reviews and submits. |
| Core operating principle | AI finds potential infringement. Humans verify it. BrandShield prepares and manages the response. |

# How to read this document

This version describes what the repository **actually does today**. Every capability carries one of these labels:

| Label | Meaning |
| --- | --- |
| **Built** | Implemented and covered by automated tests or smoke checks |
| **Built (demo)** | Implemented as a clearly labelled simulation or sandbox; not a live integration |
| **Partial** | Implemented in part; the gap is stated |
| **Not built** | Described in the original blueprint but not implemented |

Detailed design lives in `docs/` (architecture, database, API, threat model, legal guardrails, setup, QA, milestones). This file is the product-level summary. The original v1.1 planning blueprint is `docs/SRS.md`.

# Document control

| **Item** | **Description** |
| --- | --- |
| Status | MVP vertical slice implemented; not certified for production |
| Audience | Product owner, engineers, QA, security reviewer |
| Scope | Responsive web app (React) served by a Node/Express API; no native mobile app |
| Important limitation | No system can guarantee that Google or another provider will remove a URL or shut down a website. Each recipient decides for itself. |

# 1. Executive summary

BrandShield helps a clothing brand monitor the internet for suspected unauthorized use of its product photography, artwork, prints and logos. The company keeps a private library of protected assets, runs scans, reviews AI-generated matches, preserves evidence and manages takedown cases.

Its Google copyright-request workflow is a **guided handoff**. BrandShield assembles the exact URLs, original-work description, claimant details, evidence and draft declarations, then validates them. A designated human approver reviews and affirms the declarations. BrandShield then opens the official Google form with a copyable package. **It does not submit anything to Google itself**, and a request is only marked *Submitted* after a person records a confirmed submission.

BrandShield is not a court, a law firm, a hosting provider or a Google enforcement agent. AI results are leads for human review, not legal conclusions.

# 2. Goals and non-goals

## 2.1 Goals

- Give the brand one auditable workspace from discovery to evidence to an authorized request and its outcome.
- Reduce manual effort in finding copied product photos and in preparing complaints.
- Keep traceable, hashed evidence and a full audit history of material changes.

## 2.2 Non-goals (unchanged from the blueprint)

- Guaranteeing removal by Google or any host.
- Declaring any person or website guilty of infringement.
- Submitting legal declarations without a human's explicit review and approval.
- Bypassing authentication, CAPTCHAs, robots.txt or rate limits.
- Giving legal advice or deciding who owns a copyright or trademark.
- Native iOS/Android apps.

# 3. Users, roles and permissions

## 3.1 Current mode: single company

`SINGLE_COMPANY=true` is the default outside tests. The application works with one primary company and **two roles**:

| **Role (UI name)** | **Stored as** | **Capabilities** |
| --- | --- | --- |
| Admin | `owner` | Everything in the workspace: brands, claimant authorities, assets (upload and Insert CSV), scans and schedules, review, cases, requests and approvals, members and invitations, settings and integrations, billing, audit log, reports. Only an Admin can approve a takedown request. |
| User | `reviewer` | View-only access to brands, assets, members and organization; run scans (`scans.manage`); review matches; manage cases and evidence; prepare takedown requests; view and export reports. **Cannot** upload or import assets, edit brands or claimant authorities, manage members or settings, approve requests or view the audit log. |

- On first start with an empty database, the company, a default brand and a default administrator are created (`ADMIN_USERNAME` / `ADMIN_PASSWORD`; the shipped defaults are `Admin` / `Admin`). **Change these before exposing the app to anyone.**
- At startup, legacy roles are collapsed: owner/manager/legal approver become Admin; reviewer/viewer become User.
- SaaS-only screens and routes (landing page, onboarding wizard, platform admin console, tenant creation) are hidden in this mode.

## 3.2 SaaS mode (optional)

Setting `SINGLE_COMPANY=false` restores the multi-tenant behaviour: registration with email verification, onboarding wizard, multiple tenants, the six-role matrix (platform admin, owner, manager, reviewer, legal approver, viewer) and the platform admin console. **Built**; the automated tenant-isolation tests run in this mode.

# 4. Product modules and current status

## 4.1 Authentication and organization — **Built**

- Email/username + password (scrypt with per-user salt), `HttpOnly` / `SameSite=Lax` session cookies, CSRF header on unsafe requests, rate-limited auth endpoints.
- Optional TOTP multi-factor authentication, password change and reset, email verification, invitations.
- Every tenant-owned query is scoped by `tenant_id`.
- Email is an **outbox only** (a database table); real delivery is **not built**.

## 4.2 Brand profile and rights-holder records — **Built**

- Brand name, legal entity, country, website, contact and authorized representative.
- Claimant authority records (copyright owner, authorized agent, etc.) with supporting documents; authority approval requires a document or reference.

## 4.3 Protected asset library — **Built**

- Upload JPG, PNG and WebP (up to 15 MB) with title, type, SKU, collection, season, description and rights notes. Magic-byte, MIME and dimension validation.
- Stored privately with SHA-256 checksum, dHash and aHash perceptual fingerprints, average colour and a thumbnail; version history with replacement.
- Filter by brand, type, collection and status; search by title, SKU and collection.
- **Asset types:** product photo, campaign image, logo, artwork, textile print, design drawing, product description, other.

### 4.3.1 Bulk import by CSV of page URLs ("Insert CSV") — **Built**

The Asset Library header offers **Upload assets** and **Insert CSV**. (The earlier "Import from Shopify" button has been replaced; the Shopify export endpoint still exists on the server but is not linked from the interface.)

- The user selects a brand and uploads a CSV (up to 25 MB) containing a column of full page URLs (`http://` or `https://`). A header such as `url`, `link` or `product url` is optional; otherwise the column with the most URLs is used.
- For each URL the server fetches the page through the SSRF-guarded fetcher, picks the **first photo** (the `og:image` if present, otherwise the first usable `<img>`; up to two further candidates are tried if the first cannot be imported) and creates a protected asset of type product photo.
- The asset title comes from the page title; the page URL is recorded as `Source: <url>` in the description, and rights notes record the import origin.
- **No limit** on the number of URLs per file (bounded only by the 25 MB file size). Runs in the background with four parallel workers; a progress view shows imported, already-in-library and failed counts plus up to 20 per-URL errors.
- **Duplicates are skipped:** a URL repeated in the file is used once; a page already imported for the same brand is skipped without being fetched; a photo whose URL or SHA-256 checksum is already in the library is skipped.
- Plan quotas and storage limits still apply to every imported asset. The run is audited (`asset.import.csv_urls`).
- Known limits: pages that only render images with JavaScript, or without an `og:image`, may yield the wrong first image or fail. Job progress is held in server memory and is lost if the server restarts mid-import.

## 4.4 Internet discovery and scan orchestration — **Built / Partial**

| **Source** | **Status** | **Notes** |
| --- | --- | --- |
| Live public-page crawl | **Built** | User-supplied seed URLs and same-origin links; checks `robots.txt`; page, size and rate limits; SSRF protection. Coverage is limited to the seeds. |
| Search API discovery | **Built; credentials not bundled** | Bing Web Search, SerpAPI (Google Lens reverse-image search) or Google Programmable Search, configured in Settings → Integrations (encrypted at rest) or by environment. Shows "Not configured" until connected. SerpAPI needs `PUBLIC_BASE_URL` reachable by the provider while the scan runs. |
| Manual URL inspection | **Built** | Fetches one public page or image URL supplied by the user. |
| Mock provider | **Built (demo)** | Generates simulated reposts; every record is labelled `MOCK`. Controlled by `MOCK_DISCOVERY`. |

- Manual and **scheduled scans** (in-process scheduler, 60-second tick), cancellation, quota consumption, coverage details (method, images inspected, errors) and per-scan history.
- No search-result HTML scraping, CAPTCHA bypass or hidden endpoints. The platform does not claim coverage of the whole internet.

## 4.5 Matching and risk scoring — **Built (perceptual only)**

- Compares assets with discovered images using dHash and aHash distance plus colour and aspect-ratio signals; every match stores a score, a priority (High / Medium / Low review priority, never "proven infringement"), the model version and per-signal explanations.
- Configurable minimum similarity (`MIN_SIMILARITY`, default 70).
- **Not built:** embedding model, vector search, OCR. The UI states that no embedding/OCR service is configured. Recall on crops, rotations and heavy edits is limited.

## 4.6 Human review and case creation — **Built**

- Detection list and detail with original vs found image, domain, score and signals.
- Review decisions with a required reason: confirm for investigation, false positive, authorized use, needs more information, duplicate, escalate.
- Only a human-confirmed detection can become a case; multiple detections can be grouped into one case.

## 4.7 Evidence collection and preservation — **Built / Partial**

- Timestamped HTTP snapshot of public URLs with SHA-256 hashes, source URL, status and reviewer notes; mock URLs get a clearly labelled mock snapshot.
- Captured HTML is served as a `text/plain` attachment, never rendered on the app's origin.
- Case export as a ZIP with an audit manifest; PDF request packages.
- **Not built:** browser screenshots of remote pages (planned only after legal/technical review). No screenshots are fabricated.

## 4.8 Google copyright request assistant — **Built (guided handoff only)**

- Separate request records per recipient type (Google Search delisting, Google product, host/platform); copyright-only legal basis in this release.
- Package builder with validation: exact content URLs (not homepages), duplicate URLs, claimant authority, missing evidence.
- **Approval gate:** only the assigned approver (an Admin) can approve; every declaration must be affirmed, the current declaration-version string must match and the approver types their display name. Rejection requires notes. Editing a prepared or approved package returns it to Draft and invalidates the approval.
- **Handoff:** opens the configured official form with a copyable package. A request becomes *Submitted* only when a person records a confirmed submission with a reference; without a reference it is *Submission unconfirmed*.
- States: Draft, Ready for approval, Approved, Submitted, Submission unconfirmed, Acknowledged, More information requested, Action taken, Rejected, Closed.
- **Not built (deliberately):** automated submission, browser autofill, CAPTCHA bypass or private endpoints. Autofill remains a disabled feature flag pending a compliance review.

## 4.9 Case and takedown management — **Built**

- Case list/detail with timeline, notes, detections, assets, evidence, communications, outcomes and status synchronization with requests; audit history of material changes.
- **Partial:** reminders and follow-up dates are limited; reopening and counter-notice handling are basic.

## 4.10 Notifications — **Built (in-app) / Built (demo) email**

- In-app notifications with read/unread and per-user preferences.
- Email goes to the database outbox only; no verified sending domain or delivery events.

## 4.11 Dashboard, analytics and reports — **Built**

- Dashboard KPI cards and charts (detections over time, cases by status, domains, categories, scan health, plan usage).
- Reports with filters, metric definitions and CSV and PDF export.

## 4.12 Plans, billing and quotas — **Built (sandbox)**

- Plan limits (brands, assets, scans, seats, storage) enforced **server-side** with usage records. In single-company mode the company runs on the Enterprise plan.
- Plan changes and cancellation are sandbox operations. **Not built:** real payment provider, taxes, invoices.

## 4.13 Administration — **Built**

- Single-company mode: Admins manage members, settings, integrations and the audit log in-app.
- SaaS mode: platform admin console with aggregate counts, tenant status, feature flags, provider health, abuse reports, official-form configuration and an audit summary. It exposes **no route to tenant assets, evidence or claimant data**.

# 5. Key workflows (as implemented)

## 5.1 First run

1. Start with an empty database. The default company, brand and administrator are created automatically.
2. Admin signs in, changes the default password, adds brand and claimant details, invites teammates.
3. Admin builds the asset library by uploading photos or by **Insert CSV** with a list of product page URLs.
4. Admin connects a search provider (optional) and sets up scans or schedules.

## 5.2 Detection to verified case

1. A scan (live crawl, search API, manual URL, or mock) records candidate URLs and images with coverage details.
2. The matcher scores each candidate and records explainable signals.
3. A reviewer compares original and found images and records a reasoned decision.
4. A confirmed detection is turned into a case; evidence is captured and hashed.

## 5.3 Google request workflow

1. Create a request from a case; choose the recipient route.
2. Prepare the package; fix any validation errors.
3. Assigned approver reviews every URL and affirms every declaration, then approves.
4. Open the official form via the guided handoff and complete it manually.
5. Record the outcome. If the reference is missing, the status stays *Submission unconfirmed*.
6. Track acknowledgement, requests for more information and Google's decision separately from one another.

# 6. Functional requirements — implementation status

| **ID** | **Requirement** | **Status** | **Evidence** |
| --- | --- | --- | --- |
| FR-001 | Tenant isolation | Built | Cross-tenant API/file/list tests in `app.test.ts` |
| FR-002 | Role-based access | Built | Central permission matrix and middleware; role tests |
| FR-003 | Asset upload and validation | Built | MIME/magic/size/dimension checks; private storage; CSV import tests (`shopifyImport.test.ts`, `csvUrlImport.test.ts`) |
| FR-004 | Scan traceability | Built | Provider, mock flag, query, timings, credits, coverage recorded |
| FR-005 | AI explainability | Built | Score, priority, signals JSON, model version |
| FR-006 | Human review gate | Built | Premature case creation rejected |
| FR-007 | Evidence integrity | Built | Timestamps, SHA-256, manifest, ZIP export |
| FR-008 | Google form assistant | Built (handoff) | Never marks Submitted without confirmation |
| FR-009 | Legal declaration | Built | Assigned approver, all declarations, typed name, version |
| FR-010 | Recipient separation | Built | Separate request records, routes and statuses |
| FR-011 | Notifications | Partial | In-app and outbox only |
| FR-012 | Billing limits | Built (sandbox) | Server checks and usage records |
| FR-013 | Audit history | Built | Actor, tenant, time, action, metadata |
| FR-014 | Export | Built | Tenant-scoped CSV, PDF and ZIP; audited |
| FR-015 | Bulk asset import from page URLs | Built | CSV of URLs, first photo per page, unlimited rows, duplicate skipping |
| FR-016 | Single-company mode | Built | Two roles, default admin bootstrap, SaaS routes hidden |

# 7. Non-functional requirements — current position

| **Area** | **Current state** |
| --- | --- |
| Security | scrypt passwords, optional TOTP, CSRF header, Helmet headers, rate limits, Zod validation, SSRF guard on every outbound fetch (private IP, redirect, port and size checks), private file storage with membership-checked and HMAC-signed access, encrypted integration secrets. Residual risks are in `docs/THREAT_MODEL.md`. |
| Privacy | Tenant-scoped data; platform admins cannot open customer evidence; no training on customer assets. Retention and deletion workflows are **not built**. |
| Reliability | Scans and imports run in-process in the background. **Jobs are not durable**: a restart loses in-flight import progress and the scheduler is a single in-process loop. |
| Performance | Suitable for MVP load; image analysis is synchronous within background workers. |
| Scalability | Single Node process with SQLite and local disk. Not horizontally scalable. |
| Accessibility | Responsive layout, labels and keyboard support; no formal WCAG audit. |
| Observability | Structured JSON request logs with request IDs and a `/api/health` endpoint. No metrics or error tracking service. |
| Maintainability | TypeScript throughout, numbered migrations, Vitest suite, typecheck scripts, docs in `/docs`. |
| Portability | Dockerfile and `docker-compose.yml`; configuration by environment variables (`.env.example`). |

# 8. Architecture as built

| **Layer** | **Implemented choice** |
| --- | --- |
| Web | React 18, Vite, TypeScript, Tailwind CSS, React Router (single-page app served by the API in production) |
| API | Node.js 24+, TypeScript, Express 4, Zod, Multer, Helmet, express-rate-limit |
| Database | SQLite through built-in `node:sqlite`; numbered migrations in `server/src/db/migrations.ts` (file: `data/brandshield.db`) |
| Images | `sharp` for validation, thumbnails and perceptual features; `cheerio` for extracting images and titles from HTML |
| Object storage | Private local directory (`STORAGE_DIR`, default `./storage`), tenant-prefixed keys |
| Background work | In-process: scan scheduler tick, scan execution, CSV/Shopify import workers (4 in parallel) |
| Documents | `pdfkit` for PDFs, `archiver` for ZIP bundles |
| Email / payments | Outbox adapter / sandbox only |
| Tests | Vitest + Supertest (59 server tests at last run) plus `npm run smoke` and optional `npm run ui:smoke` |
| Deployment | `npm run build && npm start` on port 4000, or Docker. Quick public access during development was via a Cloudflare quick tunnel (changes URL on each start; no uptime guarantee). |

**Not implemented relative to the blueprint:** Next.js, PostgreSQL/pgvector, Redis/BullMQ, S3-compatible storage, Python image workers, managed auth, real payments, real email.

# 9. Data model (implemented tables)

`users`, `sessions`, `email_tokens`, `plans`, `tenants`, `memberships`, `invitations`, `subscriptions`, `brands`, `claimant_authorizations`, `documents`, `assets`, `asset_versions`, `scan_schedules`, `scans`, `scan_results`, `matches`, `cases`, `case_detections`, `case_notes`, `evidence_items`, `requests`, `request_urls`, `approvals`, `communications`, `notifications`, `usage_records`, `audit_logs`, `email_outbox`, `feature_flags`, `provider_health`, `google_forms`, `abuse_reports`, `search_integrations`.

Rule: every tenant-owned record carries `tenant_id` or is reachable through a parent whose tenant is enforced. Large binaries live in private storage, not in the database. Full column detail: `docs/DATABASE.md`.

Naming differences from the blueprint: `protected_assets` → `assets`; `takedown_requests` → `requests`; `scan_jobs` → `scans`.

# 10. API surface (implemented)

All routes are under `/api`, require authentication and tenant membership unless noted, and are permission-checked on the server.

| **Area** | **Endpoints** |
| --- | --- |
| Health | `GET /health` (public) |
| Authentication | `POST /auth/register, /login, /logout, /mfa, /verify-email, /resend-verification, /forgot-password, /reset-password, /change-password, /mfa/setup, /mfa/enable, /mfa/disable`; `GET /auth/me` |
| Tenant and members | `GET/PATCH /tenants/current`, `GET /tenants/audit`, `GET /tenants/members`, `POST/DELETE /tenants/invitations`, `PATCH/DELETE /tenants/members/:id`, integrations (`GET/PUT/DELETE`, test) |
| Brands | `GET/POST /brands`, `GET/PATCH /brands/:id`, claimant authorities and documents |
| Assets | `GET/POST /assets`, `GET/PATCH /assets/:id`, new version upload, `POST /assets/import/csv-urls` (page-URL CSV), `POST /assets/import/shopify` (Shopify export, not linked in the UI), `GET /assets/import/:jobId` |
| Scans | `GET /scans/providers`, `GET/POST /scans`, `GET /scans/:id`, `POST /scans/:id/cancel`, schedules (`GET/POST/PATCH/DELETE`, `POST /scans/schedules/:id/run`) |
| Matches | `GET /matches`, `GET /matches/:id`, `PATCH /matches/:id/review`, `POST /matches/:id/takedown` |
| Cases | `GET/POST /cases`, `GET/PATCH /cases/:id`, detections, notes, evidence, `POST /cases/:id/export`, `GET /cases/:id/manifest`, communications |
| Requests | `GET /requests`, `GET/PATCH /requests/:id`, `POST /requests/cases/:caseId/requests`, `/:id/prepare`, `/:id/approval`, `/:id/handoff`, `/:id/submission`, `/:id/status`, `GET /:id/package.pdf` |
| Reports and billing | `GET /reports/overview`, `/reports/export.csv`, `/reports/export.pdf`; `GET /billing/subscription, /usage`; `POST /billing/change-plan, /cancel` |
| Notifications | `GET /notifications`, `POST /notifications/:id/read, /read-all`, `PATCH /notifications/preferences` |
| Files | `GET /files/view` (authenticated), `GET /files/download` (signed URL) |
| Platform admin (SaaS mode) | `/admin/overview, /tenants, /flags, /providers, /abuse, /google-forms, /audit` |

See `docs/API.md` for request and response detail.

# 11. Google integration guardrails (unchanged and enforced)

- Maintain a configurable official-form URL (`GOOGLE_LEGAL_HELP_URL`, editable by administrators in SaaS mode).
- Confirm the reporting party owns the work or is authorized; require exact content URLs; separate copyright from trademark, counterfeit and other bases.
- Show every URL and its supporting evidence before approval; require an explicit approval and affirmation by a human.
- Never store Google credentials, reuse personal sessions, bypass CAPTCHA or rate limits, or call private endpoints.
- Record whether the package was prepared, handed off, or confirmed submitted — these are different states. Receipt confirmation is not removal.

Official starting points: Google "Report content for legal reasons" (https://support.google.com/legal/answer/3110420), "Overview of legal content removals" (https://support.google.com/legal-help-center/answer/13948866), "Copyright removal FAQs" (https://support.google.com/transparencyreport/answer/7347743), "Misuse policy" (https://support.google.com/legal-help-center/answer/13949470).

# 12. Configuration

Key environment variables (see `.env.example`; never commit real secrets):

| **Variable** | **Purpose** |
| --- | --- |
| `PORT`, `APP_ORIGIN`, `PUBLIC_BASE_URL` | Listening port, app origin, and a publicly reachable URL (needed for SerpAPI/Lens) |
| `DB_PATH`, `STORAGE_DIR` | SQLite file and private storage directory |
| `SESSION_SECRET`, `SESSION_TTL_DAYS` | Session signing and lifetime — **set a strong secret outside development** |
| `SINGLE_COMPANY`, `COMPANY_NAME`, `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Single-company mode and default administrator |
| `MOCK_DISCOVERY`, `ENABLE_LIVE_DISCOVERY`, `ENABLE_OUTBOUND_FETCH` | Discovery modes and the master switch for outbound fetching (also required by the CSV import) |
| `CRAWL_DEFAULT_PAGES`, `CRAWL_MAX_PAGES`, `MIN_SIMILARITY`, `LENS_MAX_RESULTS` | Crawl and matching limits |
| `SEARCH_PROVIDER`, `SEARCH_API_KEY`, `SEARCH_ENGINE_ID`, `SEARCH_MARKET`, `SEARCH_RESULT_LIMIT` | Search provider defaults |
| `EMAIL_ADAPTER`, `GOOGLE_LEGAL_HELP_URL`, `SERVE_WEB` | Email adapter, official form URL, serve the built web app from the API |

# 13. Screens (implemented)

Login/Register/Verify/Forgot/Reset/Invite, Dashboard, Brands and Brand detail, **Asset library** (grid, filters, upload, Insert CSV, detail and versions), Scan centre (scans, schedules, providers), Detections and Detection detail, Cases and Case detail, Requests and Request detail (composer, approval, handoff), Reports, Settings (Organization, Members & roles, Notifications, Plan & usage, Integrations, Security, Audit log; tabs shown depend on role), Legal page. SaaS mode adds the Landing page, Onboarding wizard and Admin console.

# 14. Plans

Four plans are seeded (Starter, Growth, Professional, Enterprise) with server-enforced limits. Pricing and final quotas are placeholders until provider, inference, storage and support costs are measured. Single-company mode uses Enterprise.

# 15. Status against the roadmap

| **Phase** | **Status** |
| --- | --- |
| 0 — Discovery and foundations | Done (documented in `docs/`) |
| 1 — Foundation (auth, roles, brands, assets, audit) | Done |
| 2 — Detection MVP | Mostly done: live crawl, search-API adapters, mock demo, perceptual matching, review and evidence. No licensed provider credentials bundled; no embeddings/OCR |
| 3 — Case and Google assistant | Done (guided handoff; no autofill) |
| 4 — Commercialization | Partial: quotas, sandbox billing, outbox email, reports, admin done; payments, real email, retention, hardened production topology not built |
| 5 — Expansion | Not started |
| Post-blueprint additions | Single-company mode; bulk **Insert CSV** page-URL asset import (unlimited rows, duplicate skipping) |

# 16. Testing and quality

- 59 server tests (Vitest + Supertest): authorization, tenant isolation, upload validation, perceptual matching, scans, review, cases, evidence export, request validation and approval, Google handoff states, Shopify and CSV-URL import parsing, single-company behaviour.
- `npm run typecheck` (server and web), `npm run smoke` (live API checks), `npm run ui:smoke` (optional headless browser walkthrough).
- **Gaps:** no automated test fetches real pages for the CSV URL import (the endpoint test mocks the fetcher and the new URL-list parser has unit tests only); no load, penetration or accessibility testing; no AI evaluation set measuring precision/recall.

# 17. Known limitations and risks

| **Item** | **Detail** |
| --- | --- |
| Default credentials | `Admin` / `Admin` and a development session secret ship in the defaults; they must be changed before any public exposure. |
| Public access | The Cloudflare quick tunnel used in development gives a new random URL per start, has no uptime guarantee, and sometimes fails to start (timeouts reaching Cloudflare's API). A named tunnel or proper hosting is the stable option. |
| Non-durable jobs | Import and scan jobs live in process memory; a restart loses progress and the scheduler is single-process. |
| Perceptual-only matching | Crops, rotations, overlays and edited images may be missed; no OCR. |
| No remote screenshots | Evidence is an HTTP snapshot plus hashes, not a rendered screenshot. |
| CSV import accuracy | "First photo" depends on the page's markup; JavaScript-rendered or tag-less pages can fail or choose a non-product image. |
| Email and payments | Outbox and sandbox only. |
| Storage and database | SQLite and local disk: a single node, backups are manual (`backups/` holds ad-hoc copies). |
| Legal review | Declarations, workflows and retention have not been reviewed by counsel for any market. |

# 18. Recommended next steps

1. Replace default credentials and the session secret; decide on stable hosting or a named tunnel.
2. Make background jobs durable (queue or persisted job table) so imports and scans survive restarts.
3. Production data layer: PostgreSQL, S3-compatible private storage, backups and monitoring.
4. Connect a licensed search provider and add an embedding/OCR adapter with an evaluation set.
5. Real email delivery, payment provider (if SaaS mode is used), retention/deletion and legal-hold workflows.
6. Counsel review of the Google workflow and declaration wording for the launch market.

# 19. Glossary

| **Term** | **Meaning** |
| --- | --- |
| Protected asset | A company-supplied original image, logo, design or print used as a reference. |
| Candidate match | A discovered item that looks similar; not a legal finding. |
| Detection | A candidate match with source metadata and review status. |
| Case | A human-reviewed investigation grouping detections, evidence and actions. |
| Takedown request | A request to a platform, search engine or host asking for action. |
| Delisting | Removal of a URL from search results; it does not necessarily remove the source page. |
| Claimant | The person or entity asserting ownership or authorized representation. |
| Evidence bundle | URLs, snapshots, timestamps, hashes, source assets and notes, exported with a manifest. |
| Insert CSV | The Asset Library bulk import that takes a CSV of page URLs and saves each page's first photo. |
| Single-company mode | Configuration in which one company workspace is used and only Admin and User roles exist. |

# Appendix A — Product principle to preserve

**AI FINDS POTENTIAL INFRINGEMENT.  
HUMANS VERIFY IT.  
BRANDSHIELD PREPARES AND MANAGES THE RESPONSE.**

The platform's value is not merely finding similar images. Its value is a dependable, secure and auditable workflow from discovery to evidence to an appropriately authorized request and its outcome.
