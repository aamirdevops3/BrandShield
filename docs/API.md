# API contract

Base URL: `/api`. Same-origin only; no CORS is enabled. Responses are JSON except file downloads, CSV and ZIP exports.

## 1. Conventions

| Concern | Rule |
| --- | --- |
| Session | `bs_session` HttpOnly cookie (`SameSite=Lax`, `Secure` in production), 7-day default expiry |
| CSRF | Every `POST`, `PATCH`, `DELETE` must carry `X-CSRF: 1`. Requests without it fail `403`. |
| Tenant context | Every tenant-scoped endpoint requires `X-Tenant-Id`. Missing → `401`; non-member → `403`; suspended workspace → `403`. |
| Errors | `{"error":{"code","message","details?","requestId"}}` |
| Validation | Zod failures → `422`, with `details: [{path,message}]` |
| Quotas | `403` with code `quota_exceeded` and `details` describing the limit |
| Rate limits | Auth endpoints per IP; public abuse intake per IP. No general API limiter yet. |
| Pagination | `GET /matches` supports `limit`/`offset`; other collections are capped (50–200). Production should standardise cursor pagination. |

Public endpoints: `POST /auth/register`, `POST /auth/login`, `POST /auth/mfa`, `POST /auth/verify-email`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `GET /plans`, `GET /invitations/:token`, `GET /public/google-forms`, `POST /public/abuse-reports`, `GET /health`, and signed file downloads.

## 2. Authentication

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/auth/register` | `{email,password,displayName,inviteToken?}`. Email verification token is returned as `devVerifyUrl` only in demo mode. |
| POST | `/auth/login` | Returns `{user,memberships}` or `{mfaRequired,challenge}` |
| POST | `/auth/mfa` | `{challenge,code}` → session |
| POST | `/auth/logout` | Clears session |
| GET | `/auth/me` | Current user and memberships |
| POST | `/auth/verify-email` | `{token}` |
| POST | `/auth/resend-verification` | Authenticated; demo returns `devVerifyUrl` |
| POST | `/auth/forgot-password` | Always generic success; demo returns `devResetUrl` |
| POST | `/auth/reset-password` | `{token,password}`; invalidates all sessions |
| POST | `/auth/change-password` | Authenticated; invalidates other sessions |
| POST | `/auth/mfa/setup` | Returns `{secret,uri}`; not enabled until confirmed |
| POST | `/auth/mfa/enable` | `{code}` |
| POST | `/auth/mfa/disable` | `{password}`; audited |

## 3. Organizations, members and invitations

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/tenants` | any authenticated user |
| POST | `/tenants` | verified email; creates owner membership + trial subscription |
| GET | `/tenants/current` | active membership; returns tenant, plan, usage, role, permissions |
| PATCH | `/tenants/current` | `org.manage` |
| GET | `/tenants/audit` | `audit.view` |
| GET/PUT/DELETE | `/tenants/current/search-integration` | `org.manage`; per-tenant search provider, encrypted API key, CSE ID; keys are never returned |
| POST | `/tenants/current/search-integration/test` | `org.manage`; runs one provider query and returns result hosts/titles, never the key |
| GET | `/tenants/members` | `members.view` |
| POST | `/tenants/invitations` | `members.manage`; seat + approver quotas |
| DELETE | `/tenants/invitations/:id` | `members.manage` |
| PATCH | `/tenants/members/:id` | `members.manage`; role/status; last-owner protection |
| DELETE | `/tenants/members/:id` | `members.manage`; last-owner protection |
| GET | `/invitations/:token` | public; masked email, role, tenant |
| POST | `/invitations/:token/accept` | authenticated + verified; email must match |

## 4. Brands, claimant authority and documents

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/brands` | `brands.view` |
| POST | `/brands` | `brands.manage`; brand quota |
| GET | `/brands/:id` | `brands.view`; includes authorizations, documents, members |
| PATCH | `/brands/:id` | `brands.manage` |
| POST | `/brands/:id/authorizations` | `authorizations.manage`; user must be an active member |
| PATCH | `/brands/:brandId/authorizations/:id` | `authorizations.manage`; approval requires document or reference |
| POST | `/brands/:id/documents` | `authorizations.manage`; multipart `file`, `title`, `docType`, optional `authorizationId` |
| GET | `/brands/:id/documents/:documentId` | returns a 5-minute signed download URL |

## 5. Assets

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/assets?brandId&type&collection&status&q` | `assets.view` |
| POST | `/assets` | `assets.manage`; multipart file + metadata; validates MIME, size, dimensions; computes SHA-256, dHash, aHash, colour, thumbnail |
| GET | `/assets/:id` | `assets.view`; versions + detections |
| PATCH | `/assets/:id` | `assets.manage` |
| POST | `/assets/:id/versions` | `assets.manage`; additive new version, old version preserved |

## 6. Scans, schedules and review

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/scans/providers` | Provider metadata/availability: live crawl, search API (configured?), manual URL, demo mock; setup hints |
| POST | `/scans` | `{brandId,provider:"crawl"|"search"|"manual"|"mock",assetIds?,seedUrls?,searchQueries?,maxPages?,manualPageUrl?,manualImageUrl?}`. Live crawl fetches public seeds; search uses the configured API (SerpAPI runs Google Lens visual search and needs `PUBLIC_BASE_URL`); mock is demo-only. Returns coverage. |
| GET | `/scans` / `/scans/:id` | Tenant-scoped history/detail including `coverage_json` (pages/images/robots/errors) |
| POST | `/scans/:id/cancel` | Only queued/running |
| GET | `/scans/schedules/list` | Schedules with provider/query config |
| POST | `/scans/schedules` | Requires plan scheduled scans; `{brandId,provider:"crawl"|"search"|"mock",cadence,seedUrls?,maxPages?}` |
| PATCH/DELETE | `/scans/schedules/:id` | Toggle/cadence or delete |
| POST | `/scans/schedules/:id/run` | Run now using the stored seed/query configuration |
| GET | `/matches` | Filters: `status,priority,brandId,assetId,domain,minScore,from,to,limit,offset` |
| GET | `/matches/:id` | Full comparison, signals, evidence, case link |
| PATCH | `/matches/:id/review` | `{status,reason,notes?}`; confirmed/false_positive/authorized/needs_info/duplicate/escalated; blocked if linked to active request |
| POST | `/matches/:id/takedown` | Human review decision: `{decision:"send"|"skip",reason,notes?}`. `send` confirms the detection, opens a case and prepares DRAFT requests; `skip` records a false positive. Nothing is submitted without later human approval. |

## 7. Cases and evidence

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/cases` | `cases.view`; filters status/brand/priority/owner |
| POST | `/cases` | `cases.manage`; only human-confirmed, unattached matches |
| GET | `/cases/:id` | `cases.view`; detections, evidence, requests, notes, correspondence, timeline |
| PATCH | `/cases/:id` | `cases.manage`; cannot resolve/close with active requests; closure reason required |
| POST | `/cases/:id/detections` | `cases.manage`; only confirmed, unattached |
| DELETE | `/cases/:id/detections/:matchId` | blocked if evidence exists or a request references it |
| POST | `/cases/:id/notes` | `cases.manage` |
| POST | `/cases/:id/evidence` | `evidence.manage`; `{matchId}`; mock snapshot or SSRF-guarded HTTP capture; unique per case+match |
| GET | `/cases/:id/evidence` | `evidence.view` |
| POST | `/cases/:id/export` | `reports.export`; ZIP + manifest.json; returns 15-minute signed URL |
| GET | `/cases/:id/manifest` | `evidence.view` |
| POST | `/cases/:id/communications` | `cases.manage`; channel, direction, summary, body, occurredAt |

## 8. Requests, approvals and submission

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/requests` | `requests.view` |
| GET | `/requests/:id` | `requests.view`; package, URLs, evidence, validation, approvals, form, declarations, allowed transitions |
| POST | `/requests/cases/:caseId/requests` | `requests.prepare`; copyright-only composer; auto-links evidence by match |
| PATCH | `/requests/:id` | `requests.prepare`; only draft/ready/approved; editing resets to draft and invalidates approval |
| POST | `/requests/:id/prepare` | `requests.prepare`; zero blocking errors; requires approver; sets ready_for_approval |
| POST | `/requests/:id/approval` | `requests.approve`; assigned approver only; all declarations affirmed; name match; declaration version exact |
| POST | `/requests/:id/handoff` | `requests.prepare` or `requests.approve`; approved only; returns package, form, automation-unavailable reason; no status change |
| POST | `/requests/:id/submission` | approved/unconfirmed; `submitted_with_reference` requires `confirm:true` + reference; otherwise `submitted_unconfirmed` |
| POST | `/requests/:id/status` | prepare/approve; recipient outcomes only, transition map enforced |
| GET | `/requests/:id/package.pdf` | `requests.view`; returns 10-minute signed URL |

Approval body:

```json
{
  "decision": "approved",
  "declarationVersion": "brandshield-google-copyright-working-copy/2026-11",
  "declarations": [{ "id": "good_faith", "affirmed": true }],
  "affirmName": "Priya Raman",
  "notes": "Reviewed every URL and the evidence."
}
```

Submission body:

```json
{ "outcome": "submitted_with_reference", "externalReference": "GGL-1234", "confirm": true, "notes": "Submitted on the official form." }
```

## 9. Reports, billing and notifications

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/reports/overview?from&to&brandId` | KPIs, series, cases by status, domains, categories, coverage, review funnel, definitions |
| GET | `/reports/export.csv?type=requests|cases|matches` | Audited tenant-scoped CSV |
| GET | `/reports/export.pdf?from&to&brandId` | Signed PDF summary |
| GET | `/billing/subscription` | Plan, subscription, usage, plans, sandbox note |
| POST | `/billing/change-plan` | `billing.manage`; sandbox only; prevents downgrade below usage |
| POST | `/billing/cancel` | `billing.manage`; sandbox, read-only state, no deletion |
| GET | `/billing/usage` | Usage snapshot + limits |
| GET | `/notifications` | In-app notifications + unread count |
| POST | `/notifications/:id/read` / `/notifications/read-all` | Mark read |
| PATCH | `/notifications/preferences` | `{emailNotifications:boolean}` |

## 10. Platform administration

All require `is_platform_admin`; none exposes tenant evidence content.

`GET /admin/overview`, `GET /admin/tenants`, `PATCH /admin/tenants/:id/status`, `GET|PATCH /admin/flags`, `GET /admin/providers`, `GET|PATCH /admin/abuse`, `GET|PATCH /admin/google-forms`, `GET /admin/audit`.

## 11. Files

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/files/view?key=…` | Session cookie; derives tenant from `tenants/<tenantId>/…`; verifies membership; HTML forced to `text/plain` attachment |
| GET | `/files/download?token=…` | HMAC-signed, expiring token; audit-logged |

## 12. Request state transitions

```
draft → ready_for_approval | closed
ready_for_approval → approved | draft | closed
approved → draft (via edit) | closed (outcome endpoint)
submitted → acknowledged | more_info_requested | action_taken | rejected | closed
submission_unconfirmed → submitted (reference recorded) | acknowledged | more_info_requested | action_taken | rejected | closed
acknowledged → more_info_requested | action_taken | rejected | closed
more_info_requested → acknowledged | action_taken | rejected | closed
action_taken → closed
rejected → closed | draft
closed → draft
```

`submitted` is never reachable through the generic status endpoint.
