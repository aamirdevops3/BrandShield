# Threat model and security posture

Scope: the implemented MVP. This is a working threat model, not a certification or a substitute for an independent security review.

## 1. Assets to protect

- Customer originals, thumbnails, campaign images, textile prints and logos.
- Evidence snapshots, attachments, hashes and case exports.
- Claimant identity, authority records and legal declarations.
- Request packages, approvals, recipient references and correspondence.
- Tenant membership, roles, invitations and audit history.
- Session tokens, password hashes, MFA secrets, signing secrets.
- Platform integrity, provider quotas and billing state.

## 2. Actors

| Actor | Trust |
| --- | --- |
| Anonymous internet user | Untrusted; can reach landing, auth, public form info, abuse intake |
| Authenticated tenant member | Trusted per role only; never trusted to enforce tenant scoping |
| Brand Owner / Manager / Reviewer / Legal Approver / Viewer | Role-scoped; server checks every action |
| Platform administrator | Trusted for aggregate operations; explicitly **not** granted customer-evidence access |
| Background scheduler | Internal, limited to mock scans for enabled schedules |
| Remote website / host | Untrusted input (HTML, images, redirects, headers) |
| Email/payment/discovery provider (future) | External integration; must be authenticated and validated |

## 3. Trust boundaries

1. Browser ↔ API: cookie session + CSRF header + same-origin.
2. API ↔ tenant data: every query scoped by membership-derived tenant ID.
3. API ↔ filesystem: validated storage keys, tenant-prefixed paths, membership or signed-token check.
4. API ↔ remote URLs: SSRF guard, DNS/IP validation, redirect re-validation, size/time caps.
5. API ↔ captured HTML: never rendered on-origin; served as text/plain attachment.
6. Platform admin ↔ tenant content: no route; only aggregate counts.
7. Application ↔ provider adapters: mock/live status explicit; no fake success states.

## 4. Threats and mitigations

| Threat | Mitigation in MVP | Residual risk |
| --- | --- | --- |
| Cross-tenant IDOR | Tenant ID from membership, all SQL scoped, 404 for foreign IDs, file membership check; automated tests | Future endpoints must maintain the pattern; no DB-level RLS in SQLite |
| Tenant enumeration | UUID-like prefixed IDs, 404 responses, aggregate-only admin | IDs are not secrets; authorization is the control |
| Session theft / fixation | HttpOnly, SameSite=Lax, Secure in prod, random 32-byte token stored hashed, server-side expiry, session rotation on password change | No absolute idle timeout, no device management, no session revocation UI |
| CSRF | Custom `X-CSRF` header required for unsafe methods + SameSite cookie | If a reverse proxy rewrites headers incorrectly, defence degrades |
| Brute force / credential stuffing | scrypt hashes, strong password policy, rate limit on auth, generic login errors | No account lockout, MFA optional, no breached-password check |
| Stored XSS via uploaded images/SVG | Only JPEG/PNG/WebP accepted, sharp re-encodes thumbnails; SVG uploads rejected; CSP | Image parser vulnerabilities in dependencies remain possible |
| Stored XSS via captured HTML | HTML served `text/plain` attachment, never iframed/rendered; evidence page only metadata | Users could download and open a malicious file locally |
| SSRF via manual URL / crawl / evidence | Protocol/port allowlist, blocked hostnames, DNS resolution + private-IP checks, redirect re-validation, size/time caps, feature flag | DNS rebinding between check and fetch; redirects to public proxies serving internal content; egress network controls are still required |
| Crawler ignores site restrictions or overloads a host | robots.txt fetched and enforced, per-host crawl delay, page/image caps, 60s deadline, identifying user-agent | robots.txt unavailable is treated per RFC 9309 as allow-with-no-rules; a site may still dislike automated access. Respect takedown/block requests operationally |
| Search-result scraping / terms violation | No search HTML scraping; only configured Bing/SerpAPI/Google CSE APIs; keys held in env or an encrypted per-tenant store; provider labels visible | Provider terms, quotas and regional coverage must be reviewed before production |
| Protected asset exposed to search provider | SerpAPI Google Lens receives a short-lived signed URL (15 min) scoped to one tenant asset; plaintext keys are never sent to the browser | Anyone holding the signed URL during its TTL can fetch that asset; provider retention/terms apply |
| Search API credential leakage | Tenant keys encrypted at rest with AES-256-GCM derived from `SESSION_SECRET`; only status is returned, never plaintext; excluded from logs; platform env fallback supported | No KMS/secrets manager in MVP; compromising the application secret + database permits decryption. Rotate keys and re-enter after a secret change |
| Search provider terms/quota abuse | Official APIs only; per-tenant credentials; provider errors surfaced; scan credits limit usage | Quotas/costs depend on provider; rate limiting for test queries is minimal |
| Crawled image parser attack | sharp decode, format/area caps, normalization, private storage; captured HTML never rendered on-origin | No antivirus/CDR; malicious image exploit depends on libvips/sharp patching |
| File traversal | Key regex, `..`/double-slash rejection, path bound to storage root | Symlink attacks are unlikely in the app path but should be prevented by filesystem policy |
| Malicious uploads / malware | MIME + magic-byte decode, dimension/size limits, private storage, no execution path | **No antivirus scanning**; production must integrate malware scanning/CDR |
| Quota abuse / cost blowout | Server-side plan checks for brands/assets/seats/scans/storage; usage records; scan credit cost | No general request rate limiting; scheduler could retry; provider costs not modelled |
| Unauthorized approval | Approval requires permission, assignment, zero errors, all declarations, exact version, typed name; audited | A compromised legal-approver account can still approve; no dual control |
| False or improper legal claims | Human review gates, authority records, explicit warnings, recipient separation, no automatic submission, exact URL validation | Customers can still misuse the tool; acceptable-use enforcement is manual |
| Evidence tampering | SHA-256 hashes stored, original files retained, manifest in archives, audit of exports | No WORM/object-lock storage; DB/storage admins could alter data |
| Legal declaration version drift | Declaration version stored with approval and shown in UI/PDF | Official form wording can change; user must read the live form |
| Platform admin snooping | No tenant-evidence routes; aggregate console; audits | DB-level access by operators is out of band and not technically prevented |
| Secret leakage | `.env` ignored, `.env.example` only; session secret configurable | No secrets manager in MVP; local file permissions are the only control |
| Email spoofing / phishing | Outbox only; no real delivery | Production needs SPF/DKIM/DMARC and verified sending domains |
| Log leakage | Request path/status only, no query strings, no claimant content; evidence not logged | Error stacks could contain context; review in production aggregation |
| SQL injection | Parameterized prepared statements throughout | Raw SQL string assembly only for fixed filter fragments, not values |
| Path/URL confusion | URL validation requires absolute HTTP(S), exact non-homepage content URL for requests | Legitimate complex URLs may be rejected; reviewer must verify |
| Replay of signed downloads | HMAC includes key, tenant, user, expiry; short TTL | Bearer links can be shared within TTL; no one-time use |
| Resource exhaustion | Body limits, upload limits, image pixel cap, fetch caps, scan result cap | No global concurrency control/queue; a single process can be saturated |

## 5. Authorization model

- Server-side role matrix in `server/src/lib/permissions.ts`.
- Every protected route uses `requireAuth`, `requireTenant`, and either `requirePermission` or `requireAnyPermission`.
- Tenant ownership of the target record is checked in the query, not merely by ID format.
- Files: tenant derived from the storage key + active membership; exports and downloads use short-lived signed tokens.
- Platform admin routes use a separate guard and never receive a tenant context.

## 6. Data protection and retention

Implemented:
- private filesystem storage outside the web root;
- hashed session and email tokens;
- no full evidence content in logs;
- private `Cache-Control` on files;
- deletion is not exposed through the UI;
- exports are audited.

Required before production:
- TLS termination and HSTS (config enables HSTS in production; no TLS termination is bundled);
- encryption at rest for DB and object storage;
- managed secret storage and rotation;
- malware scanning for uploads and evidence;
- retention schedule reviewed by counsel (assets, scans, evidence, correspondence, audit);
- deletion/export self-service with legal-hold exceptions;
- backup encryption, restore drills and incident response;
- dependency scanning and patch SLAs; `npm audit` at last run reports three moderate advisories in the `archiver` dependency chain and no high/critical production advisories.

## 7. Abuse and acceptable use

The platform must not be used to send bulk notices based only on AI scores, publish accusations, contact alleged infringers automatically, or bypass provider controls. The product shows warnings and requires human approval, but enforcement of customer misuse is policy and support led. Production needs an acceptable-use policy, abuse triage, suspension process and an appeals/correction workflow.

## 8. Security testing done

- Cross-tenant reads, list isolation, file access and signed exports tested.
- CSRF-less state change rejected.
- Viewer write attempt rejected.
- Submission before approval rejected.
- Approval by a non-assigned user rejected.
- Partial/wrong-name declarations rejected.
- Detection locked once it supports an active request.
- Plan brand quota enforced.
- Signed download of a ZIP verified.
- Live crawl HTML/robots extraction and search-query generation unit tested.

Not done: penetration test, fuzzing, load test, malware/AV test, SSRF against live infrastructure, dependency exploit verification, TLS configuration review.
