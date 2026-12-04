# Database model

Implemented in `server/src/db/migrations.ts`; schema is applied automatically on startup and tracked in `schema_migrations`. Local/MVP database: SQLite. Production target: PostgreSQL.

## 1. Tenant ownership rule

Every tenant-owned record carries `tenant_id` directly or is reachable through a parent whose tenant ownership is enforced. Queries in the API always include the tenant in the `WHERE` clause. Example: evidence belongs to a case; request URLs belong to a request; request belongs to a case; case belongs to a tenant.

Cross-tenant IDs return `404`. This is tested for requests, assets, cases, lists and file previews.

## 2. Tables

| Table | Purpose | Key relationships / notes |
| --- | --- | --- |
| `users` | Global user identity, scrypt password hash, MFA secret, email verification, notification prefs, platform-admin flag | Unique email (case-insensitive) |
| `sessions` | Hashed session tokens, expiry, UA/IP | Belongs to user; HttpOnly cookie token is never stored raw |
| `email_tokens` | Single-use verification and password-reset tokens | Hashed token, kind, expiry, used_at |
| `plans` | Plan catalogue and JSON limits/features | Seeded: starter, growth, professional, enterprise |
| `tenants` | Customer organization, plan, status, trial, settings JSON, region | Slug unique |
| `memberships` | User↔tenant role and status | Unique (tenant,user); roles: owner, manager, reviewer, legal_approver, viewer |
| `invitations` | Pending invites with hashed token and role | Email + tenant; expiry; accepted_at |
| `subscriptions` | Tenant subscription state and provider reference | Sandbox provider; period dates |
| `brands` | Brand/legal entity, contact profile, website, description | Unique slug per tenant |
| `claimant_authorizations` | Claimant capacity, reference, validity, approval state | Links brand + user; evidence via documents |
| `documents` | Private rights/authority documents | Object key, MIME, size, SHA-256; optional authorization link |
| `assets` | Protected work metadata, current version, dimensions, dHash, aHash, average colour, status | Private object lives in `asset_versions` |
| `asset_versions` | Immutable versions of an asset file | Object key, thumb key, checksum, uploader |
| `scan_schedules` | Recurring crawl/search/mock scans | Daily/weekly, enabled, provider, query JSON (seeds/queries/page budget), next/last run |
| `search_integrations` | Per-tenant search provider credentials | Provider, AES-256-GCM encrypted API key, optional CSE ID, updated_by/at. Plaintext keys are never stored or returned. |
| `scans` | Scan traceability: provider, mock flag, status, query JSON, coverage JSON, timings, credits, coverage note, error | Tenant + brand |
| `scan_results` | Discovered page/image metadata; mock flag; optional local image key | Unique (scan, found_url) dedupe |
| `matches` | Candidate comparison: score, priority, signals JSON, model version, review state/reason | Unique (scan_result, asset); tenant + asset + result |
| `cases` | Investigation grouping: case number, status, priority, owner, closure reason | Unique case number; tenant + brand |
| `case_detections` | Case↔match join | Primary key (case, match); one case per match in workflow |
| `case_notes` | Internal notes | Tenant + case |
| `evidence_items` | Snapshot metadata, object keys, SHA-256, capture method, HTTP status, limitations, metadata JSON | Unique (case, match) |
| `requests` | Recipient-specific package: type, legal basis, status, form URL, claimant/package/validation JSON, approver, handoff/submission/reference/outcome | Tenant + case |
| `request_urls` | Exact reported URLs with optional asset/match/evidence links and notes | Tenant + request |
| `approvals` | Human decision, declaration version, declaration snapshot JSON, notes, timestamp, IP | Immutable history; edits invalidate by state change |
| `communications` | Inbound/outbound correspondence, including automatic outcome summaries | Tenant + case + optional request |
| `notifications` | Per-user in-app events and read state | Tenant + user |
| `usage_records` | Auditable usage events (scan credits; storage bytes derive from the private tenant directory) | Metric + source ID |
| `audit_logs` | Actor, tenant, action, entity, metadata JSON, IP, timestamp | Append-only via application code |
| `email_outbox` | Local email adapter queue: recipient, subject, body, template, status | No real delivery claim |
| `feature_flags` | Mock discovery, outbound fetch, browser autofill, automated submission, scheduler | Platform-admin managed |
| `provider_health` | Provider label/status/mock flag/note | Mock and manual seeded |
| `google_forms` | Official route URLs/instructions/verification metadata | Platform-admin verified |
| `abuse_reports` | Platform-misuse reports, unlinked or linked to a tenant | Public intake, admin triage |

## 3. Request status values

`draft`, `ready_for_approval`, `approved`, `submitted`, `submission_unconfirmed`, `acknowledged`, `more_info_requested`, `action_taken`, `rejected`, `closed`.

Validation ensures:
- `approved` requires `ready_for_approval` + a recorded affirmation.
- `submitted` is only reachable through the submission endpoint with a confirmed human action and a reference.
- Generic status updates accept only recipient outcomes and follow the transition map in `server/src/services/requestState.ts`.

## 4. Indexing

Indices cover tenant lookups on memberships, brands, assets, scans, results, matches, cases, evidence, requests, usage and audit. Match queries additionally index `(tenant_id, review_status)` and `asset_id`. For Postgres, add composite indexes reflecting report filters (tenant, created_at) and case/request joins, then verify with `EXPLAIN ANALYZE`.

## 5. Storage keys

```
tenants/<tenantId>/assets/<assetId>/v<n>.<ext>
tenants/<tenantId>/assets/<assetId>/thumb-v<n>.webp
tenants/<tenantId>/brands/<brandId>/documents/<docId>.<ext>
tenants/<tenantId>/scans/<scanId>/mock-<assetId>-<n>.jpg
tenants/<tenantId>/scans/<scanId>/web-<hash>.webp
tenants/<tenantId>/cases/<caseId>/evidence/<evidenceId>.html
tenants/<tenantId>/cases/<caseId>/evidence/<evidenceId>-attachment.<ext>
tenants/<tenantId>/cases/<caseId>/exports/<caseNumber>-evidence-bundle.zip
tenants/<tenantId>/requests/<requestId>/package-<ts>.pdf
tenants/<tenantId>/reports/report-<ts>.pdf
```

Keys are validated against traversal, and preview access derives the tenant from the key and re-checks membership. Large binaries are never stored in the database.

## 6. Migrations and seeding

- Migrations are numbered, transactional and append-only. Never edit an applied migration; add a new one.
- `npm run seed` **destroys** the local DB and demo storage and recreates two demo tenants, seven users, generated images, three mock scans, reviewed matches, an approved request, a resolved historical request and an invitation.
- Demo passwords are documented in the README and printed by the seed. Never use them in production.

## 7. Production migration notes

1. Translate `node:sqlite` calls to a Postgres pool (keep repository/service boundaries).
2. Add DB-level tenant enforcement where possible (RLS with session tenant, or mandatory repository filter).
3. Move JSON columns to `jsonb` with validation; add partial indices for active requests.
4. Add encrypted managed backups, point-in-time recovery and tested restore drills.
5. Define retention periods per table with counsel; implement deletion/legal-hold workflows rather than ad-hoc deletes.
6. Large evidence files remain in private object storage with lifecycle policies; the DB stores keys and hashes only.
