# Milestone plan

The SRS instructs implementers to work in small, testable milestones. This is the plan actually followed, with honest status. Complexity is relative (S = under a day, M = 1–3 days, L = 4–10 days for one experienced engineer including tests and docs).

## 1. Phase status

| Phase | Scope in SRS | Status in this repository | Notes |
| --- | --- | --- | --- |
| 0 — Discovery & foundations | Providers, rights workflow, threat model, architecture, design system, data model | **Done (documented)** | Architecture, schema, API, threat model, legal guardrails, setup and QA docs in `/docs` |
| 1 — SaaS foundation | Auth, tenant isolation, roles, brand profile, asset library, private storage, audit | **Done** | Local scrypt auth, TOTP MFA, membership roles, invitations, tenant-scoped APIs, hashed storage, audit log |
| 2 — Detection MVP | Compliant discovery, image similarity, scans, review, evidence | **Mostly done** | Live public-page crawl + optional search-API discovery (Bing/SerpAPI/Google CSE); labelled demo mock; dHash/aHash/colour/aspect matching; review queue; evidence capture; coverage details. No licensed image-search provider credentials are bundled, and no embedding/OCR model |
| 3 — Case & Google assistant | Cases, evidence bundle, request preparation, approval, guided form handoff | **Done** | Case workflow, hashed evidence, ZIP manifest, validation, designated approval, declaration versioning, guided handoff, honest submission states, outcome tracking. No browser autofill or automation |
| 4 — SaaS commercialization | Plans, billing, quotas, email, reports, admin, hardening | **Partially done** | Plan limits enforced server-side, sandbox plan changes, outbox email, reports/CSV/PDF, admin aggregate console, notifications. No payment provider, verified email delivery, automated retention, backups or hardened production topology |
| 5 — Expansion | More providers, advanced analytics, agencies, mobile | **Not started** | — |

## 2. Work breakdown

| ID | Task | Depends on | Acceptance criteria | Complexity | Status |
| --- | --- | --- | --- | --- | --- |
| M0.1 | Repo scaffold, TS server + Vite web, env config | — | `npm run build` succeeds; health endpoint | S | Done |
| M0.2 | Architecture/schema/API/threat/legal/setup docs | M0.1 | Docs reviewed; mock/live distinctions explicit | M | Done |
| M1.1 | Auth: register, verify, login, reset, sessions, MFA | M0.1 | Session cookie, scrypt, TOTP, rate limit, audit | M | Done |
| M1.2 | Tenants, memberships, invitations, RBAC | M1.1 | Cross-tenant denial; role checks server-side | M | Done |
| M1.3 | Brand profile + claimant authority + documents | M1.2 | Brand CRUD; authority approval requires doc/reference | M | Done |
| M1.4 | Asset library, validation, versions, private files | M1.2 | JPG/PNG/WebP validated; SHA-256 + hashes; no public files | M | Done |
| M1.5 | Audit log + tenant audit view | M1.2 | Material actions record actor/tenant/time/before-after | S | Done |
| M2.1 | Live discovery adapters: public crawl + optional search API | M1.4 | Real network fetch, robots/rate/SSRF limits, image extraction and comparison; mock remains labelled demo | L | **Done** |
| M2.2 | Manual URL inspection with SSRF guard | M2.1 | Public URL fetch; private IP/redirect/size guards; no crawling | M | Done |
| M2.3 | Perceptual features + explainable scoring | M1.4 | Score, priority, model version and per-signal explanation | M | Done |
| M2.4 | Review workflow | M2.3 | Reasoned decisions; no auto cases; audit | S | Done |
| M2.5 | Licensed discovery provider / search credentials | legal/provider review | Provider credentials, terms, cost and coverage verified; adapter tests and metering | L | **Adapter done; credentials not bundled** |
| M2.6 | Embeddings/OCR provider adapter + evaluation set | M2.5, model evaluation | Versioned, calibrated, measured precision/recall; cost controls | L | **Not started** |
| M2.7 | Remote screenshot/browser evidence | legal/technical review | Lawful capture, storage, hashes, limitations; no bypass | M | **Not started** |
| M3.1 | Cases + confirmed detection grouping | M2.4 | Only confirmed detections; one case per match; audit | S | Done |
| M3.2 | Evidence snapshots + manifest + ZIP export | M1.4, M3.1 | Timestamped hashes; HTML safe; signed download | M | Done |
| M3.3 | Request composer + validation | M3.2, M1.3 | Exact URLs; authority; duplicate/missing evidence checks; copyright-only | M | Done |
| M3.4 | Approval gate + declaration versioning | M3.3 | Assigned approver; all declarations; typed name; edit invalidates | M | Done |
| M3.5 | Guided handoff + submission state honesty | M3.4 | No auto-submit; reference required for `submitted`; unconfirmed state | M | Done |
| M3.6 | Outcome/correspondence tracking | M3.5 | States separate; case status sync; audit | S | Done |
| M3.7 | Browser autofill / official automation | legal + Google terms review | Must be permitted, user-initiated, reversible; feature-flagged; never required | M | **Blocked/deferred** |
| M4.1 | Plans + quota enforcement + usage records | M1.2 | Server-side limits for brands/assets/seats/approvers/scans/storage | M | Done |
| M4.2 | Sandbox subscription management | M4.1 | Trial/active/cancelled states; downgrade guard; read-only state | S | Done (sandbox) |
| M4.3 | Notifications + outbox email | M1.2 | In-app events; delivery adapter status; approval emails | M | Done (outbox) |
| M4.4 | Reports + CSV/PDF exports | M1.4, M3 | KPIs, filters, definitions, tenant-scoped exports, audit | M | Done |
| M4.5 | Admin console | M1.1, M4.1 | Aggregate only; tenant status, flags, providers, abuse, forms, audit | M | Done |
| M4.6 | Real payment provider | merchant/tax review | Eligibility, settlement, tax, currency; webhooks; no surprise overages | L | **Not started** |
| M4.7 | Real email provider + verified domain | provider review | SPF/DKIM/DMARC, delivery events, bounce handling | M | **Not started** |
| M4.8 | PostgreSQL + queue + object storage topology | cost/ops review | Managed DB/bucket/queue, backups, migrations, load test | L | **Not started** |
| M4.9 | Retention/deletion + legal hold | counsel | Documented retention, exports, deletion workflow, audit | M | **Not started** |
| M5.1 | Additional discovery providers/analytics/agency/mobile | commercial validation | Each passes legal/security/cost/reliability review | XL | **Not started** |

## 3. Acceptance criteria mapping

| FR | Where satisfied | Test evidence |
| --- | --- | --- |
| FR-001 Tenant isolation | Membership-derived tenant, scoped SQL, file checks | `app.test.ts` cross-tenant requests/assets/cases/files/lists |
| FR-002 Role-based access | Central matrix + middleware | `google.test.ts` + viewer/owner API tests |
| FR-003 Asset upload | MIME/magic/dimensions/size, private storage, processing state | API test upload; manual inspection |
| FR-004 Scan traceability | Provider/mock flag/query/timings/credits/coverage/results | Scan test asserts coverage and mock flag |
| FR-005 AI explainability | Score, priority, signals JSON, model version | Perceptual + match API tests |
| FR-006 Human review | Confirmation required before case; approval gate | Premature case rejected; owner approval rejected |
| FR-007 Evidence integrity | Timestamps, SHA-256, manifest, ZIP | Evidence + manifest/export test |
| FR-008 Google form assistant | Validated package; no auto-submit; unconfirmed state | Prepare/approval/handoff/submission tests |
| FR-009 Legal declaration | Assigned approver, all declarations, typed name, version | Partial/wrong-name/non-assigned tests |
| FR-010 Recipient separation | Separate request records/routes/status | Implemented; UI copy checked (no automated assertion) |
| FR-011 Notifications | In-app + outbox rows | Implemented; notification API not yet unit-tested |
| FR-012 Billing limits | Server checks + usage records | Brand quota test; scan/asset checks manual |
| FR-013 Audit history | Audit on material changes | Case timeline + tenant/admin audit views |
| FR-014 Export | Tenant-scoped CSV/PDF/ZIP + audit | ZIP/manifest test; CSV/PDF smoke-tested |

## 4. Recommended next milestone

**M4.8a — Production data layer and queue (highest priority):**

1. PostgreSQL migration with RLS or repository-level tenant enforcement.
2. Redis/BullMQ for scans, image processing, emails and exports.
3. S3-compatible private bucket with SSE, AV scanning and lifecycle rules.
4. Backup/restore drill, health checks, metrics and alerting.
5. Load test with realistic dashboard filters and concurrent scans.

Then M2.5/M2.6 (licensed discovery + evaluated matching) and M4.6/M4.7 (payments/email), each behind explicit contracts and compliance review.
