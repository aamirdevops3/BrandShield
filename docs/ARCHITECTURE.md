# Architecture

Status: implemented MVP baseline, 23 November 2026.

This document records the architecture actually built in this repository, why it differs from the suggested stack in the SRS, and what must change before a production launch.

## 1. Context

BrandShield is a multi-tenant B2B SaaS workspace for clothing brands to:

1. Keep private, versioned reference assets with rights context.
2. Discover suspected reuse through a provider adapter (mock locally, manual URL inspection for one public page).
3. Compare images with explainable perceptual signals.
4. Require a human to review and confirm a candidate.
5. Group confirmed detections into a case, capture hashed evidence and export a bundle.
6. Prepare a recipient-specific copyright request, validate it, require a designated approver's affirmation, guide completion of the official Google form, and record what actually happened.

**The platform is not an enforcement agent, a court or a law firm. It does not auto-submit declarations and does not guarantee removal.**

## 2. System shape

```
┌──────────────────────────── Browser (React SPA) ────────────────────────────┐
│ Landing · Auth · Dashboard · Brands · Assets · Scans · Review · Cases        │
│ Requests · Reports · Settings · Admin                                        │
└───────────────────────────────────┬──────────────────────────────────────────┘
                                    │ same-origin fetch, HttpOnly session cookie,
                                    │ X-CSRF header, X-Tenant-Id header
┌───────────────────────────────────▼──────────────────────────────────────────┐
│ Express API (TypeScript)                                                     │
│  auth · tenant context · RBAC · session · audit · rate limits · validation   │
│                                                                              │
│  services: images/perceptual · discovery · evidence · google · pdf ·         │
│            notifications/email · usage/quota · scheduler · storage           │
└───────────────┬───────────────────────────────┬──────────────────────────────┘
                │                               │
      SQLite (node:sqlite)                Private local object storage
      relational records, audit,          server/storage/tenants/<tenantId>/…
      plans, usage, outbox                (no public bucket; signed URLs only)
```

Production replacements are deliberately isolated behind service boundaries (see §7).

## 3. Stack

| Layer | Implemented choice | Why |
| --- | --- | --- |
| Web | React 18, Vite, TypeScript, Tailwind CSS, React Router, Lucide icons | Fast local build, full control of accessible B2B UI, no SSR requirement for an authenticated dashboard |
| API | Node.js 24+, TypeScript, Express 4 | Boring, well-understood HTTP layer; typed services and central validation |
| Validation | Zod | Request validation and typed schema errors |
| Database | SQLite via built-in `node:sqlite` | Zero native-service setup for the MVP; no extra native DB module; trivially seedable for demos and tests |
| Image processing | `sharp` | Decoding, validation, thumbnails, dHash/aHash feature extraction, mock variants |
| Object storage | Local private directory behind a storage service | Same interface needed for S3/R2/GCS later; no public file paths |
| Jobs | In-process scheduled scan loop (60s tick) + synchronous scan execution | Smallest honest MVP; production requires Redis/BullMQ or managed queue |
| Email | Database outbox adapter | Avoids fake "sent" claims; swap for a verified transactional provider |
| Payments | Sandbox plan changes only | No merchant/provider eligibility review has been done |
| Tests | Vitest + Supertest | Unit, integration, tenant-isolation and end-to-end API confidence |
| Deployment | Node process or Docker image | Container-friendly, env-configured, stateless except DB/storage |

## 4. Architecture decisions (ADRs)

### ADR-001 — SQLite for the MVP, PostgreSQL for production

**Decision:** Use `node:sqlite` with raw SQL and numbered migrations for local/MVP deployment.

**Rationale:** the horizontal-slice requirements are relational (tenants, memberships, evidence, approvals), not vector-heavy. SQLite allows a zero-dependency demo and deterministic in-memory integration tests. The SQL is portable in shape and every query is tenant-scoped.

**Consequences / production gate:** PostgreSQL is required before multi-instance production. Use a connection-per-request pool, row-level tenant filters or RLS, managed backups and encrypted disks. `pgvector` becomes relevant only if a real embedding model is introduced. Table/column names are already snake_case and portable.

### ADR-002 — Vite SPA instead of Next.js

**Decision:** Build the web app as a Vite + React SPA served by the API process in production.

**Rationale:** the product is authenticated, client-heavy and does not need SEO or SSR beyond a marketing page. A single build artifact and same-origin API simplify auth/CSRF and eliminate a second runtime.

**Consequences:** the public landing page is client-rendered. If organic acquisition or server-rendered marketing becomes important, move the landing page to Next.js or a static site generator while keeping the app SPA.

### ADR-003 — Perceptual hashes only; no pretend ML embeddings or OCR

**Decision:** Use dHash + aHash + average colour + aspect ratio, with a versioned model string and per-signal explanations. No embedding vector is stored and no OCR is performed in the MVP.

**Rationale:** requirements ask for explainable similarity and warn against presenting AI leads as legal conclusions. Implementing a real embedding/OCR provider without evaluating licensing, cost, bias and coverage would create false confidence. The UI explicitly says no embedding/OCR service is configured.

**Consequences:** recall on crops, rotations, overlays and heavily edited images is limited. A production provider adapter must record model version, calibration and evaluation metrics. The schema already stores model version and signals JSON on every match.

### ADR-004 — Live crawl + optional search API; mock is demo-only

**Decision:** Ship a real public-page crawler (user-supplied seed URLs and same-origin links) and an optional search-API adapter (`bing`, `serpapi`, `google_cse`). SerpAPI runs Google Lens reverse-image search: each protected asset is exposed through a short-lived signed URL, and returned visual matches are downloaded and compared. Keep the mock provider only as a clearly labelled demo simulator. Live providers cap results/images/bytes and use the SSRF guard. Search discovery never scrapes search-result HTML and never bypasses CAPTCHAs or logins.

**Rationale:** brand protection needs real internet evidence. Internet-wide reverse-image/text discovery is not legally/operationally possible without a licensed provider, so the product must either use an official API or clearly limit coverage. The crawler provides immediate utility for known sources without pretending to cover the web.

**Consequences:** live crawl coverage depends on the user's seeds; search coverage depends on provider ranking, quotas and region. SerpAPI requires `PUBLIC_BASE_URL` to be reachable by the provider while the scan runs; an expired tunnel makes search discovery unavailable. A scan may return zero candidates when images are below the 45/100 discovery threshold. Coverage details (method, images inspected, errors) are recorded and shown. Provider credentials, pricing and terms must be reviewed before enabling search in production.

### ADR-005 — Guided handoff, never automated Google submission

**Decision:** No submission API, browser automation, hidden endpoint, CAPTCHA bypass or credential sharing is implemented. The final step opens the official form and presents a copyable, validated package. A request becomes `submitted` only after a human explicitly confirms they submitted it and records a reference. Without a reference it becomes `submission_unconfirmed`.

**Rationale:** product and legal guardrails. Google's form and terms change; brittle automation would create false submission claims and legal risk.

**Consequences:** users complete the form manually. The handoff is honest and auditable. Browser autofill remains a disabled feature flag and needs a compliance review plus explicit user initiation if ever built.

### ADR-006 — Private local storage with authenticated and signed access

**Decision:** Store originals, thumbnails, evidence, PDFs and ZIPs under `server/storage/tenants/<tenantId>/…`. Serve previews only through a cookie-authenticated route that derives the tenant from the key and checks membership. Use short-lived HMAC-signed URLs for downloads and exports. Never render captured HTML on the application origin (served as `text/plain` attachment).

**Rationale:** prevents cross-tenant URL guessing and stored-XSS from captured remote pages, while keeping the MVP self-contained.

**Consequences:** production must replace the local filesystem with a private S3-compatible bucket, server-side encryption, lifecycle rules, malware scanning and signed URL issuance. Keys already include a tenant prefix.

### ADR-007 — Approval requires a designated human and declaration version

**Decision:** A request can be approved only by the assigned user with the `legal_approver` or `owner` role (owner excluded if assigned elsewhere), from `ready_for_approval`, with zero blocking validation errors, every declaration explicitly affirmed, the exact current declaration-version string, and the approver's typed display name. A rejection must include notes. Editing a prepared/approved package invalidates approval and returns it to `draft`.

**Rationale:** no unattended legal attestation; approvals are evidence.

**Consequences:** assigning an approver is mandatory in practice. The declaration working copy is versioned locally; the authoritative wording is always the official form. Counsel must review the wording and approval UX per market.

### ADR-008 — Platform administrators have no customer-evidence access

**Decision:** The platform admin console exposes aggregate counts, tenant/subscription state, feature flags, provider health, abuse reports, official form configuration and a metadata-free audit summary. It has no route that opens tenant assets, evidence, claimant data or request packages.

**Rationale:** least privilege and tenant trust. Exceptional support access would need a time-limited, tenant-visible grant; it is deliberately not implemented rather than added silently.

### ADR-009 — Sandbox billing and outbox email are explicit, not disguised

**Decision:** Plan changes, cancellation and usage enforcement are real; payments are not. Emails are written to a database outbox and labelled as local-only. `demoMode` is displayed in the UI. There is no fake "email sent" state.

**Rationale:** the SRS demands honesty about mocks and provider availability.

## 5. Request lifecycle

```
draft ──prepare(validation passes)──▶ ready_for_approval
  ▲                                        │
  │◀── edit (invalidates) / reject ────────┤
  │                                        ▼
  └────────────── edit ◀─────────────── approved
                                           │
                       guided handoff (no status change)
                                           │
                    human records submission┴──────────────┐
                                           │               │
                                           ▼               ▼
                                       submitted     submission_unconfirmed
                                           │               │
                                           ▼               ▼
                     acknowledged / more_info_requested / action_taken / rejected / closed
```

`submitted` is reachable only through the dedicated submission endpoint with explicit confirmation and a reference. Approval itself never changes the submission state.

## 6. Tenant isolation

1. Session resolves a user; no tenant data is read before that.
2. `X-Tenant-Id` selects an active membership; the API rejects requests without one.
3. Every SQL read/write includes `tenant_id = ?` (directly or through a parent join).
4. Cross-tenant resource IDs return `404` rather than revealing existence.
5. File preview keys embed the tenant and membership is re-checked.
6. Download/export tokens embed tenant, user, key and expiry and are HMAC-signed.
7. Automated tests exercise cross-tenant reads, files and exports.

## 7. Adapter seams for production

| Seam | Current implementation | Production replacement |
| --- | --- | --- |
| Discovery | Live crawl, optional search API (`bing`/`serpapi`/`google_cse`), manual URL, labelled demo mock | Additional licensed image-search/brand-protection provider with usage metering and coverage metadata |
| Matching | dHash/aHash/colour/aspect | Embedding + OCR provider adapter, versioned evaluation set, calibration, cost controls |
| Object storage | Local private directory | S3-compatible private bucket with SSE, lifecycle rules, AV scanning, presigned URLs |
| Queue | In-process scheduler | Redis + BullMQ / managed queue, idempotent jobs, retries, dead-letter queue |
| Email | Outbox table | Verified sending domain (SES/Postmark/etc.), delivery webhooks, bounce handling |
| Billing | Sandbox | Provider adapter after merchant eligibility/tax review |
| Auth | Local scrypt + TOTP | Managed auth or maintained library with MFA, recovery codes, session revocation, SSO |
| Observability | JSON logs + health endpoint | Structured logs, metrics, tracing, error tracking, job dashboards, alerting |

## 8. Non-functional posture

- **Performance:** dashboard aggregates use indexed SQL; image work is bounded (15 MB / 40 MP). Mock scans are synchronous for demo purposes and must move to a queue before scale.
- **Reliability:** scan failures are recorded with `failed` status and an error; case records are not mutated destructively by provider outages. The scheduler logs failures and backs off one day.
- **Accessibility:** responsive layouts, labels, keyboard-operable controls, visible focus rings, semantic tables, modal Escape handling. No formal WCAG audit has been performed.
- **Privacy:** assets are private; logs avoid claimant content and query strings; evidence HTML is never rendered on-origin. Retention automation is not implemented.
- **Portability:** environment-based config and a Dockerfile; no hard-coded hosting provider. SQLite is the MVP's single-node constraint.

## 9. Known production gaps (be explicit)

- Search discovery is fully supported only when a provider API key is configured; no licensed image-search provider credentials are bundled. Without it, coverage is limited to live crawl seeds and manual URLs.
- No ML embeddings or OCR yet; perceptual hashes are real but recall on heavy transformations is limited.
- No screenshots/browser rendering of remote pages (server-side HTML snapshot only).
- No production payment provider; plan/quota schema is ready but merchant/tax review is not done.
- No real email delivery or verified sending domain; outbox only.
- No malware scanning, no AV adapter.
- No automated retention/deletion, backup job, monitoring stack or load test.
- No general API rate limiting (only auth and public abuse intake).
- No SSO, recovery codes, ownership transfer workflow, or support-access grants.
- SQLite single-writer architecture and local filesystem are not production topology.
- Live scans are synchronous and limited to a 60-second budget; move to a queue for scale.
- Legal workflows require counsel review for each launch market.
