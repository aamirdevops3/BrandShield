**BRANDSHIELD**

Clothing Brand Protection SaaS

Software Requirements Specification (SRS) & Product Requirements Document (PRD)

Version 1.1 | 23 November 2026 | Prepared as a Claude Code development blueprint

| **Document field**       | **Value**                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product type             | Multi-tenant B2B SaaS platform                                                                                                                                |
| Working product name     | BrandShield (name subject to trademark/domain checks)                                                                                                         |
| Primary users            | Clothing, fashion, apparel and lifestyle brands; brand-protection teams; SaaS administrators                                                                  |
| Primary purpose          | Discover suspected unauthorized use of brand-owned product images, designs, logos and brand identifiers; organize evidence; assist lawful takedown workflows. |
| Core operating principle | AI identifies potential infringements. Authorized humans verify claims. The platform prepares, submits where officially supported, and tracks requests.       |

# Document control

| **Item**             | **Description**                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Status               | Initial product baseline for planning and implementation                                                                                 |
| Audience             | Founder/product owner, UI/UX designer, software engineers, QA, security reviewer and Claude Code                                         |
| Scope                | Web-first SaaS application with responsive interface; API-first backend; future mobile companion is optional                             |
| Important limitation | No system can guarantee that Google or another provider will remove a URL or shut down a website. Each recipient makes its own decision. |

# 1. Executive summary

BrandShield is a multi-tenant software-as-a-service platform that helps clothing and fashion brands monitor the internet for suspected unauthorized use of their product photography, original artwork, prints, logos, brand names and other protected assets. Each customer brand maintains a private workspace, uploads reference assets and ownership/authorization information, reviews AI-generated matches, builds evidence records and manages takedown cases.

A key product requirement is a guided Google copyright-request workflow. When a verified case appears eligible, BrandShield should assemble the relevant URLs, original-work description, claimant details, evidence and draft legal statements. It should autofill an approved Google webform only where technically and contractually permitted. The claimant must review and affirm all legal declarations. If no supported submission integration exists, the platform must provide a guided handoff rather than pretending that a request was submitted.

BrandShield is not a court, law firm, legal decision-maker, web-hosting provider or Google enforcement agent. AI results are leads for human review, not legal conclusions.

# 2. Product vision, goals and non-goals

## 2.1 Vision

Give brands a single, auditable workspace to discover suspicious online use of their intellectual property, verify evidence, and manage proportionate enforcement requests.

## 2.2 Business goals

- Offer a subscription SaaS product that supports multiple independent clothing brands.
- Reduce manual effort spent searching for copied product photos and designs.
- Improve the quality, consistency and traceability of infringement evidence.
- Reduce the time required to prepare accurate platform and host complaints.
- Provide case status, activity history, reporting and measurable operational outcomes.

## 2.3 Non-goals for the initial release

- Guaranteeing that Google removes a result, that a host disables a site, or that a domain is suspended.
- Automatically declaring a person or website guilty of infringement.
- Submitting legal declarations without an authorized human's explicit review and approval.
- Breaking into websites, bypassing authentication, scraping prohibited sources, or evading rate limits.
- Providing legal advice or determining ownership/validity of copyright or trademark rights.
- Building native iOS/Android apps in the MVP; responsive web is the first delivery target.

# 3. Users, roles and permissions

| **Role**                   | **Main capabilities**                                                                            | **Restrictions**                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| SaaS Super Admin           | Manage tenants, plans, global settings, service health, abuse reports and support access.        | No routine access to customer private evidence unless explicitly authorized and audited. |
| Brand Owner / Tenant Owner | Manage organization, assets, users, billing, integrations, legal claimant profile and all cases. | Cannot access another tenant's data.                                                     |
| Brand Manager              | Manage brand assets, scanning schedules, review detections and cases.                            | Cannot change billing or tenant ownership unless granted.                                |
| Reviewer / Analyst         | Review matches, mark false positives, annotate evidence and recommend actions.                   | Cannot make final legal declarations unless separately authorized.                       |
| Legal Approver             | Review claim details, approve or reject takedown packages and affirm legal declarations.         | Must not approve claims without authority and evidence.                                  |
| Read-only Viewer           | View dashboards, cases and reports.                                                              | No editing, submission or deletion privileges.                                           |

# 4. Core product modules

## 4.1 Tenant onboarding and organization management

- Sign up, email verification, sign in/out, password reset and optional MFA.
- Create an organization/tenant, select a plan, configure organization profile and invite team members.
- Tenant isolation must apply to every database query, file operation, background job and API request.
- Support multiple brands under one tenant where the subscription permits.

## 4.2 Brand profile and rights-holder records

- Store brand name, legal entity/claimant name, country, business contact details, website and authorized representative.
- Store the claimant's role: copyright owner, authorized agent, trademark owner or other relevant capacity.
- Capture rights and authorization records, registration references where available, creation/publication dates and supporting documents.
- Track expiry/review dates for authorization documents and identify which person may approve submissions.
- Do not assume that a brand name or product purchase alone proves copyright ownership.

## 4.3 Protected asset library

- Upload original product photos, campaign images, logos, artwork, textile prints, patterns, design drawings and product descriptions.
- Store source file, thumbnail, perceptual hash/embedding, upload date, owner, asset category, product/SKU, version and rights notes.
- Support JPG, PNG and WebP initially; validate MIME type, file size and image dimensions. Additional formats can be added later.
- Allow asset grouping by collection, season, product and campaign; support replacement/version history.
- Keep private assets private and never expose original high-resolution files to other tenants.

## 4.4 Internet discovery and scan orchestration

- Create manual scans and scheduled scans based on tenant plan and available discovery providers.
- Search for exact image reuse, visually similar images, brand names, product titles, logo variants and selected keywords.
- Use compliant search APIs, licensed data providers, approved crawling and publicly accessible pages within provider terms and applicable law.
- Record source/provider, query, scan timestamp, discovered URL, page title, domain, image URL and scan status.
- Apply per-tenant quotas, rate limits, retries, provider health monitoring and scan-cost controls.
- Do not claim coverage of the entire internet; show which sources and search methods were actually checked.

## 4.5 AI matching and risk scoring

- Compare reference assets with discovered images using perceptual hashes and visual embeddings.
- Use OCR/text extraction for visible brand names, product labels and watermarks where appropriate.
- Compare logo and design similarities while accounting for cropping, resizing, color changes and image overlays.
- Produce a confidence score and explainable match signals; keep similarity separate from legal infringement determination.
- Classify candidates as High / Medium / Low review priority, not as proven infringement.
- Support configurable thresholds and model evaluation using reviewer-labelled examples.

## 4.6 Human review and case creation

- Present original and found images side by side, similarity signals, page URL, domain and supporting context.
- Reviewer actions: Confirm for investigation, False positive, Authorized use, Needs more information, Duplicate, Escalate.
- Require a reason and optional notes when rejecting a match or changing its status.
- Only a human-approved detection can be converted into an enforcement case.
- Allow multiple URLs and multiple assets to be grouped into a case when they relate to the same claim and recipient.

## 4.7 Evidence collection and preservation

- Capture timestamped screenshots of the relevant page and the exact infringing image/placement where lawful and technically possible.
- Store page URL, image URL, page title, access time, HTTP status if available, source asset, comparison output and reviewer notes.
- Preserve original evidence files and calculate cryptographic hashes to detect later changes.
- Record evidence collection method, timestamps, source and any limitations; never fabricate or alter evidence.
- Support PDF evidence bundles and downloadable case archives with an audit manifest.

## 4.8 Google copyright request assistant

- Determine whether the target is content appearing in Google Search or content hosted on a Google product; route the user to the correct legal reporting path.
- Build a Google request package containing claimant details, original work description, specific reported URLs, location of original work, evidence and contact information.
- Validate required fields, URL syntax, duplicate URLs, missing evidence and claimant authorization before allowing approval.
- Provide browser-assisted form autofill only if the current Google form permits it and the implementation complies with Google's terms and technical controls.
- Do not use hidden endpoints, reverse-engineered APIs, CAPTCHA bypass, credential sharing or techniques that evade Google's controls.
- Require the authorized claimant/agent to inspect the complete request and personally affirm declarations such as good-faith belief, accuracy and authority.
- Submission status must be recorded as Draft, Ready for approval, Approved, Submitted, Submission unconfirmed, Acknowledged, More information requested, Action taken, Rejected or Closed.
- If no official API or permitted automated submission method is available, open the official form with a prepared copyable package and guided field-by-field completion. Never label this as submitted.
- Save Google's confirmation email/reference number when supplied by the user or through an authorized email integration. Do not assume that an automated confirmation means removal.

## 4.9 Case and takedown management

- One case can contain multiple detections, assets, URLs and recipient requests.
- Track recipient, legal basis selected by the claimant, submitted URLs, submission date, reference number, correspondence and outcome.
- Support reminders, follow-up dates, escalation notes, retraction/correction workflow and closure reasons.
- Allow a case to be reopened when new evidence or a counter-notice is received.
- Keep a complete immutable-style audit history of material case changes.

## 4.10 Notifications and communications

- In-app and email notifications for new high-priority detections, review assignments, approval requests, acknowledgements, deadlines and status changes.
- Tenant-configurable notification preferences and digest frequency.
- Use an email provider integration with verified sending domain; store delivery events and failures.
- Do not send a legal complaint or make a legal representation solely because an automated scan found a match.

## 4.11 Dashboard, analytics and reports

- Overview cards: assets protected, scans completed, candidate matches, confirmed-for-investigation cases, false positives, open requests and resolved requests.
- Charts: detections over time, cases by status, source domains, asset categories, scan coverage and average review time.
- Filters by date, brand, collection, confidence, domain, reviewer, case status and recipient.
- Export CSV and PDF reports with clear definitions and date ranges.
- Do not describe search delisting as website shutdown or imply guaranteed enforcement success.

## 4.12 Subscription, billing and plan controls

- Plans with limits for brands, protected assets, scans/credits, team seats, retention and integrations.
- Payment provider integration selected after business-country and merchant eligibility review.
- Support trial, active, past due, cancelled and suspended subscription states.
- Enforce quotas on the server, not only in the user interface.
- Show usage and expected charges transparently; prevent surprise overages.

## 4.13 SaaS administration and support

- Manage tenants, subscription plans, provider configuration, feature flags, system announcements and abuse reports.
- View aggregate operational metrics without exposing customer content by default.
- Any exceptional support access to tenant evidence must be time-limited, authorized, logged and visible to the tenant where feasible.
- Provide data export, account closure and deletion workflows subject to legal retention requirements.

# 5. Key end-to-end workflows

## 5.1 Brand onboarding

1. User registers and verifies email.
2. User creates a tenant and adds brand/legal profile.
3. User invites team members and assigns roles.
4. User uploads original assets and available ownership/authorization evidence.
5. System processes assets, creates searchable representations and displays processing status.
6. User configures scan sources, schedule and alert preferences.

## 5.2 Detection to verified case

7. A scheduled or manual scan discovers a candidate URL.
8. System stores source metadata and matching evidence.
9. AI calculates visual/text similarity and explains the signals.
10. Reviewer compares the original and found content.
11. Reviewer marks the candidate as false positive, authorized, needs more information or confirmed for investigation.
12. Authorized reviewer creates a case and selects the recipient and potential legal basis for review.

## 5.3 Google request workflow

13. BrandShield checks that the target is a Google Search result or other Google product and selects the applicable reporting route.
14. System assembles exact content URLs (not merely the website homepage), original-work references, claimant identity, authority details and evidence.
15. System validates completeness and flags uncertain ownership, unclear matches or potentially authorized uses.
16. A designated legal approver reviews every URL and the complete declaration.
17. The approver explicitly approves and affirms the required statements.
18. BrandShield uses an officially supported integration if one exists and is permitted; otherwise it opens the official Google form and assists with autofill/manual completion.
19. System records the actual submission outcome. If the browser cannot verify success, status remains Submission unconfirmed.
20. The team records acknowledgement, requests for more information and Google's final decision.

# 6. Functional requirements and acceptance criteria

| **ID** | **Requirement**       | **Acceptance criteria / test**                                                                                            |
| ------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| FR-001 | Tenant isolation      | A user in Tenant A cannot read, update, download or infer Tenant B data through UI, API, file URL, search, job or export. |
| FR-002 | Role-based access     | Every protected action is checked server-side against tenant membership and role.                                         |
| FR-003 | Asset upload          | Supported files are validated, stored privately, scanned for malware where available and assigned a processing state.     |
| FR-004 | Scan traceability     | Every scan records source, query, start/end time, status, quota consumption and discovered URLs.                          |
| FR-005 | AI explainability     | Each match shows similarity score, model/version and the signals that contributed to the score.                           |
| FR-006 | Human review          | No candidate can become a submitted legal complaint without the configured approval steps.                                |
| FR-007 | Evidence integrity    | Evidence objects have timestamps and hashes; downloads preserve the original evidence and manifest.                       |
| FR-008 | Google form assistant | System produces a validated request package and never marks it Submitted unless submission is confirmed.                  |
| FR-009 | Legal declaration     | An authorized human must review and affirm required declarations; no unattended legal attestation.                        |
| FR-010 | Recipient separation  | Google Search delisting, Google product reporting and host/platform complaints are tracked as distinct requests.          |
| FR-011 | Notifications         | Configured events generate in-app/email notifications with delivery status.                                               |
| FR-012 | Billing limits        | Plan limits are enforced by backend services and usage is auditable.                                                      |
| FR-013 | Audit history         | Material changes record actor, tenant, timestamp, action and relevant before/after values.                                |
| FR-014 | Export                | Authorized users can export permitted case records and evidence bundles without cross-tenant leakage.                     |

# 7. Non-functional requirements

| **Area**        | **Requirement**                                                                                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security        | TLS in transit; encryption at rest; secure password hashing; MFA option; least privilege; secret management; input validation; CSRF/XSS/SQL injection protections; secure file handling. |
| Privacy         | Tenant data separation; data minimization; documented retention; user export/deletion; clear privacy notice; no training on customer assets without explicit opt-in.                     |
| Reliability     | Background jobs must be retryable and idempotent; failures visible; provider outages must not corrupt case records.                                                                      |
| Performance     | Dashboard and normal API reads should feel responsive under expected MVP load; heavy image analysis and scans run asynchronously.                                                        |
| Scalability     | Stateless application services, queue-based workers, object storage and database indexing support horizontal growth.                                                                     |
| Accessibility   | Responsive design, keyboard navigation, labels, readable contrast and WCAG-informed implementation.                                                                                      |
| Observability   | Structured logs, error tracking, metrics, job monitoring and security audit logs without leaking sensitive image or claimant data.                                                       |
| Maintainability | Typed interfaces, modular services, tests, migrations, API documentation and documented setup/deployment.                                                                                |
| Portability     | Containerized deployment and environment-based configuration; avoid hardcoding a single hosting provider.                                                                                |

# 8. Suggested technical architecture

The following is a recommended starting architecture, not a mandatory constraint. Claude Code should first inspect the existing repository (if any), then propose a short architecture decision record before implementing.

| **Layer**         | **Suggested technology**                                           | **Notes**                                                                               |
| ----------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Frontend          | Next.js + TypeScript + Tailwind CSS + accessible component library | Responsive SaaS dashboard; server/client boundaries kept clear.                         |
| Backend API       | Node.js + TypeScript (NestJS or structured Express/Fastify)        | REST API initially; OpenAPI documentation; tenant context enforced centrally.           |
| Primary database  | PostgreSQL                                                         | Relational records, tenant IDs, audit records, indexes and migrations.                  |
| Vector similarity | pgvector initially; managed vector service later if needed         | Store embeddings and perform nearest-neighbour retrieval.                               |
| Object storage    | S3-compatible private object storage                               | Original assets, thumbnails, screenshots, evidence bundles; signed URLs.                |
| Background jobs   | Redis + BullMQ or managed queue                                    | Scanning, image processing, notifications, exports and retries.                         |
| Image processing  | Python workers with Pillow/OpenCV and model-serving interface      | Perceptual hashes, preprocessing and embedding generation.                              |
| AI/ML             | Provider-neutral image embedding and OCR adapters                  | Evaluate licensed APIs/models; track model version and confidence calibration.          |
| Authentication    | Secure managed auth or well-maintained auth library                | MFA, verification, sessions, recovery and organization membership.                      |
| Payments          | Provider adapter                                                   | Choose only after confirming availability and compliance for target business countries. |
| Email             | Transactional email provider adapter                               | Verification, alerts, approvals and case updates.                                       |
| Deployment        | Docker + managed app hosting + managed PostgreSQL + object storage | Separate development, staging and production environments.                              |

## 8.1 High-level system flow

**Brand workspace → Asset library → Scan scheduler → Discovery providers → AI matching → Human review  
→ Evidence vault → Case management → Google / host complaint assistant → Outcome tracking**

## 8.2 Architecture principles

- Use adapters for search providers, image models, OCR, email, payment and recipient forms so vendors can be changed.
- Do not put long-running scans or image analysis in synchronous web requests.
- Use idempotency keys and deduplication for scan results and submissions.
- Keep customer-facing status separate from internal job status.
- Version prompts, model identifiers, thresholds and provider configurations.
- Use feature flags for experimental discovery sources and browser automation.

# 9. Initial database model

| **Entity**              | **Important fields / relationships**                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| tenants                 | id, name, plan_id, status, created_at                                                                    |
| users                   | id, email, password/auth provider reference, status, MFA settings                                        |
| tenant_memberships      | tenant_id, user_id, role, invitation_status                                                              |
| brands                  | id, tenant_id, brand_name, website, legal_entity, country, contact profile                               |
| claimant_authorizations | brand_id, person/user, authority_type, evidence_file_id, validity dates, approval status                 |
| protected_assets        | id, tenant_id, brand_id, asset_type, product/SKU, object_key, hash, embedding reference, rights metadata |
| asset_versions          | asset_id, version, object_key, checksum, uploaded_by, created_at                                         |
| scan_jobs               | id, tenant_id, brand_id, source, query/config, status, scheduled_at, started_at, finished_at, usage      |
| scan_results            | id, scan_job_id, found_url, domain, page_title, image_url, discovered_at, provider reference             |
| matches                 | id, scan_result_id, asset_id, score, signals JSON, model_version, review_status                          |
| evidence_items          | id, tenant_id, case_id, type, object_key, checksum, captured_at, source_url, metadata                    |
| cases                   | id, tenant_id, brand_id, case_number, status, priority, owner_user_id, created_at                        |
| case_detections         | case_id, match_id                                                                                        |
| takedown_requests       | id, case_id, recipient_type, recipient_name, legal_basis, status, submitted_at, external_reference       |
| request_urls            | request_id, exact_content_url, asset_id, notes                                                           |
| approvals               | request_id, approver_id, decision, declaration_version, timestamp, notes                                 |
| communications          | case_id, request_id, channel, direction, message metadata, received_at                                   |
| notifications           | tenant_id, user_id, type, payload, delivery_status, created_at                                           |
| subscriptions           | tenant_id, provider, provider_customer_id, plan, status, renewal dates                                   |
| usage_records           | tenant_id, metric, quantity, source_job_id, timestamp                                                    |
| audit_logs              | tenant_id, actor_id, action, entity_type, entity_id, timestamp, metadata                                 |

Database rule: every tenant-owned record must include tenant_id directly or be reachable through a parent record whose tenant ownership is enforced. Add automated tests for cross-tenant access. Store large binaries in private object storage, not as database blobs.

# 10. API surface (initial proposal)

| **Area**          | **Example endpoints**                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------- |
| Authentication    | POST /auth/register, POST /auth/login, POST /auth/verify-email, POST /auth/mfa                |
| Tenants & members | GET /tenants/current, POST /tenants, GET /members, POST /members/invitations                  |
| Brands            | GET /brands, POST /brands, PATCH /brands/{id}                                                 |
| Assets            | POST /assets/upload-url, POST /assets/complete-upload, GET /assets, GET /assets/{id}          |
| Scanning          | POST /scans, GET /scans, GET /scans/{id}, POST /scans/{id}/cancel                             |
| Matches           | GET /matches, GET /matches/{id}, PATCH /matches/{id}/review                                   |
| Cases             | POST /cases, GET /cases, GET /cases/{id}, PATCH /cases/{id}                                   |
| Evidence          | POST /cases/{id}/evidence, GET /cases/{id}/evidence, POST /cases/{id}/export                  |
| Takedowns         | POST /cases/{id}/requests, POST /requests/{id}/prepare, POST /requests/{id}/submit-or-handoff |
| Approvals         | POST /requests/{id}/approval, GET /requests/{id}/approvals                                    |
| Reports & billing | GET /reports/overview, GET /usage, GET /billing/subscription, POST /billing/checkout          |

All endpoints require authentication and authorization unless explicitly public. Validate tenant membership on the server. Add pagination, filtering, rate limiting, request IDs and consistent error responses.

# 11. Google integration requirements and compliance guardrails

Google's published legal-removal process uses webforms and routes requests according to the Google product, region and legal basis. Copyright requests need clear, specific URLs and accurate information. Google reviews submissions and may decline URLs that are insufficiently supported, do not appear to infringe or appear to involve fair use. The platform must not promise removal.

- Maintain a configurable official-form URL and instructions, verified periodically by an administrator.
- Before any submission, confirm the reporting party is the copyright owner or an authorized representative for the relevant work.
- Ask the claimant to identify the exact original work and exact reported content URLs. A domain homepage alone is insufficient where specific content URLs are required.
- Separate copyright from trademark, counterfeit, privacy and other legal bases. Route each to the appropriate process; do not automatically label every fake product as copyright infringement.
- Display a review screen showing every URL and the evidence supporting the allegation.
- Require an explicit approval action and human affirmation of Google's current declarations.
- Do not store Google passwords, reuse personal sessions, bypass CAPTCHA, defeat rate limits or reverse-engineer private endpoints.
- Where browser autofill is used, make it user-initiated, visible and reversible; stop if the form changes or asks for additional declarations.
- Record whether the platform prepared, autofilled, handed off, or confirmed submission. These are different states.
- Keep a record of Google's acknowledgement and final outcome; confirmation of receipt is not confirmation of removal.

Official starting points for implementation review:

- **Google: Report content for legal reasons:** <https://support.google.com/legal/answer/3110420>
- **Google: Overview of legal content removals:** <https://support.google.com/legal-help-center/answer/13948866>
- **Google: Copyright removal FAQs:** <https://support.google.com/transparencyreport/answer/7347743>
- **Google: Misuse policy:** <https://support.google.com/legal-help-center/answer/13949470>

# 12. Security, privacy and legal safeguards

- Use least-privilege role permissions and tenant-scoped authorization on every operation.
- Encrypt traffic and sensitive stored data; keep API keys and provider credentials in a secrets manager.
- Use private buckets, short-lived signed download links, malware scanning and file-type validation.
- Maintain audit logs for asset access, evidence exports, approvals, submissions and administrator access.
- Define retention periods for assets, scan data, evidence, user records and legal correspondence.
- Provide privacy notice, terms of service, acceptable-use policy, takedown workflow disclaimer and customer data-processing terms.
- Obtain customer permission and confirm the customer has rights to upload and process each reference asset.
- Do not publish accusations, automatically contact alleged infringers, or send bulk legal notices based only on AI scores.
- Have qualified counsel review the product's legal workflows for each target market before launch.

# 13. UX/UI requirements

| **Screen**          | **Required content**                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Public landing page | Product explanation, use cases, pricing, security/privacy summary, FAQ, sign-up and sign-in.               |
| Onboarding wizard   | Organization, brand profile, rights-holder details, team invitation, first asset upload and scan setup.    |
| Dashboard           | KPI cards, detection trends, open approvals, recent cases, scan health and plan usage.                     |
| Brand workspace     | Brand details, products/collections, protected assets, claimant profile and authorized agents.             |
| Asset library       | Grid/list, filters, upload, previews, version history, rights notes and processing status.                 |
| Scan center         | Create scan, choose permitted sources, schedule, quotas, scan history and errors.                          |
| Detection review    | Original vs found image, source URL/domain, score/signals, evidence, reviewer actions.                     |
| Case detail         | Timeline, URLs, assets, evidence, notes, assigned users, requests and outcomes.                            |
| Takedown composer   | Recipient, legal route, claimant identity, exact URLs, evidence checklist, generated draft and validation. |
| Approval screen     | Full request preview, warnings, declarations, approver identity, approve/reject actions.                   |
| Reports             | Filters, charts, CSV/PDF exports and metric definitions.                                                   |
| Admin console       | Tenants, plans, provider health, feature flags, abuse review and audit logs.                               |

Visual direction: trustworthy B2B SaaS, clean and restrained, dark navy/teal or light neutral theme, strong information hierarchy, clear status labels and accessible contrast. Avoid alarmist language such as 'criminal' or 'confirmed thief' for AI matches.

# 14. Subscription plan framework

| **Plan**     | **Indicative target**       | **Possible limits (finalize after cost testing)**                                                  |
| ------------ | --------------------------- | -------------------------------------------------------------------------------------------------- |
| Starter      | Small independent brands    | 1 brand, limited assets, monthly scan credits, 1–2 seats, core case workflow.                      |
| Growth       | Growing fashion labels      | Multiple brands/collections, higher scan credits, team collaboration, scheduled scans and reports. |
| Professional | Established brands/agencies | Higher limits, multiple approvers, advanced reporting, evidence exports and integrations.          |
| Enterprise   | Large groups / agencies     | Custom quotas, SSO option, dedicated support, custom retention and negotiated provider usage.      |

Do not publish final quotas or pricing until image-search provider costs, model inference costs, storage, support and payment processing are measured.

# 15. MVP scope and phased roadmap

| **Phase**                         | **Scope**                                                                                                                | **Exit criteria**                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Phase 0 — Discovery & foundations | Confirm target customers, source providers, rights workflow, threat model, architecture, design system and data model.   | Approved architecture decisions, user journeys, backlog and test strategy.                        |
| Phase 1 — SaaS foundation         | Authentication, tenant isolation, roles, brand profile, protected asset library, secure storage and audit logs.          | Tenant isolation tests pass; users can onboard and manage assets.                                 |
| Phase 2 — Detection MVP           | One or two compliant discovery sources, image similarity pipeline, scan jobs, review queue and evidence capture.         | End-to-end scan produces traceable candidate matches; false positives can be dismissed.           |
| Phase 3 — Case & Google assistant | Case management, evidence bundle, Google request preparation, approval and guided form handoff/autofill where permitted. | No request can be submitted without human approval; status accurately reflects actual submission. |
| Phase 4 — SaaS commercialization  | Plans, billing, quotas, email notifications, reports, support/admin tools and production hardening.                      | A pilot tenant can subscribe, use quotas and operate without cross-tenant data exposure.          |
| Phase 5 — Expansion               | More discovery providers, advanced analytics, agency accounts and optional mobile companion.                             | New integrations pass legal, security, cost and reliability review.                               |

# 16. Testing and quality assurance

- Unit tests for authorization, matching calculations, URL validation, case transitions, quotas and request-state logic.
- Integration tests for database transactions, object storage, queues, email, payment sandbox and provider adapters.
- Tenant-isolation tests for every major API and file-download path.
- End-to-end tests for onboarding, asset upload, scan, review, case creation, approval and submission handoff.
- AI evaluation set containing true matches, transformed images, unrelated lookalikes, licensed uses and edge cases; measure precision/recall by asset type.
- Security testing for common web vulnerabilities, upload attacks, session handling, secrets and access control.
- Load tests for concurrent scans, worker queues, image processing and dashboard queries.
- Regression tests for recipient forms because external websites can change without notice.

# 17. Key risks and mitigations

| **Risk**                                      | **Mitigation**                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Google form changes or blocks automation      | Use a configurable guided handoff; never rely on brittle automation as the only submission route.                   |
| False positive AI matches                     | Human review, calibrated thresholds, explainable signals, appeal/correction workflow and no automatic legal claims. |
| Insufficient rights evidence                  | Rights-holder profile, authority records, required evidence checklist and approval gates.                           |
| Search provider limits/costs                  | Provider adapters, quotas, caching, backoff, usage metering and transparent coverage reporting.                     |
| Cross-tenant data exposure                    | Tenant-scoped authorization, private storage, automated isolation tests and security review.                        |
| Website is not removed after Google delisting | Explain Search delisting vs source-host removal; provide separate host/platform escalation workflow.                |
| Legal process varies by country and recipient | Configurable workflows and counsel review for launch markets; avoid one-size-fits-all legal advice.                 |
| Customer misuse or abusive notices            | Acceptable-use policy, human approval, audit trail, rate limits and suspension process.                             |

# 18. Success metrics

- Time from asset upload to first completed scan.
- Percentage of candidate matches reviewed by a human.
- Precision of high-priority matches on a labelled evaluation set.
- Median time from detection to case creation.
- Median time from case creation to approved request.
- Percentage of request packages passing completeness validation on first review.
- Number of requests acknowledged, actioned, rejected or requiring more information (reported separately).
- False-positive rate and customer-reported correction rate.
- Tenant activation, trial-to-paid conversion, retention and cost per active tenant.

# 19. Claude Code implementation instructions

Use this document as the product baseline. Claude Code should not attempt to generate the entire production system in one unreviewed pass. Work in small, testable milestones and ask for approval when a decision affects legal workflows, data privacy, provider terms, architecture or recurring costs.

## 19.1 Required working method

21. Inspect the repository and existing files before changing anything. Preserve working code unless a change is justified.
22. Create a /docs folder containing this SRS, architecture decisions, database schema, API contract, threat model and setup guide.
23. Create a milestone plan with issues/tasks, dependencies, acceptance criteria and estimated complexity.
24. Build a vertical slice: tenant registration → brand profile → asset upload → one discovery provider/mock → review → case → Google request draft → human approval → guided handoff.
25. Use mock adapters for external discovery and Google form flows during local development. Never pretend mock results are live.
26. Implement database migrations and seed data; never rely on manual production database edits.
27. Write unit, integration and end-to-end tests alongside each feature.
28. Use environment variables and an .env.example; never commit secrets or real customer assets.
29. Run formatting, linting, type checks, tests and build after each milestone; report failures honestly.
30. Document manual setup, provider credentials, deployment, backups, monitoring and rollback.

## 19.2 Claude Code master prompt

```
You are the senior software architect and implementation engineer for BrandShield, a multi-tenant SaaS platform for clothing-brand intellectual-property monitoring and takedown case management.

Treat the attached BrandShield SRS/PRD as the product source of truth. First inspect the existing repository and report its current stack, structure, working features, risks and missing pieces. Do not overwrite or replace existing work without explaining why.

Before coding:
1. Propose a phased implementation plan and architecture decision records.
2. Confirm the frontend, backend, database, object storage, queue, AI/image-processing and deployment choices.
3. Define tenant isolation, roles, threat model, data retention and audit requirements.
4. Identify every external provider/API required, its pricing/terms/credentials and whether it is available in the target countries.
5. Distinguish live integrations from mocks and label them clearly.

Implement one milestone at a time. For each milestone:
- Build production-quality, typed, modular code.
- Add database migrations, validation, authorization and error handling.
- Add tests and run them.
- Update documentation and report files changed, commands run, test results, known limitations and next milestone.
- Do not claim a feature works unless it has been implemented and tested.

Critical legal workflow:
AI detections are leads, not legal conclusions. Never automatically submit a copyright/trademark declaration. Google Search delisting is not the same as shutting down the source website. Prepare exact URLs, claimant details and evidence; require an authorized human to review and affirm all declarations. Use only official, permitted integrations. If no supported submission API/method exists, provide a guided official-form handoff and accurately label the request status. Never bypass CAPTCHA, authentication, rate limits or provider restrictions.

Start with the repository audit and architecture plan. Do not start large-scale implementation until the plan is reviewed.
```

# 20. Decisions to confirm before implementation

| **Decision**              | **Recommended default / question**                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| BrandShield name          | Working name only; confirm trademark and domain availability before public launch.                                     |
| Initial customer market   | Choose launch geography and legal review scope; do not assume one country's legal process applies everywhere.          |
| Discovery sources         | Select providers after checking image-search coverage, licensing, costs and terms.                                     |
| Copyright vs trademark    | Support separate claim types and evidence requirements; do not treat every counterfeit listing as a copyright case.    |
| Google submission         | MVP should prepare, validate and guide. Enable automated submission only if an official, permitted method is verified. |
| Billing provider          | Confirm merchant eligibility, settlement, tax and currency support for the business location.                          |
| Scan frequency and quotas | Set after provider and infrastructure cost tests.                                                                      |
| Retention and deletion    | Confirm retention periods and legal hold requirements with counsel.                                                    |

# 21. Glossary

| **Term**         | **Meaning**                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------ |
| Tenant           | A customer organization whose records are isolated from other customers.                         |
| Protected asset  | A customer-supplied original image, logo, design, print or other reference work.                 |
| Candidate match  | A discovered item that appears visually or textually similar; not a legal finding.               |
| Detection        | A candidate match with source metadata and review status.                                        |
| Case             | A human-reviewed investigation grouping relevant detections, evidence and actions.               |
| Takedown request | A request sent to a platform, search engine, host or other recipient asking for action.          |
| Delisting        | Removal of a URL from a search engine's results; it does not necessarily remove the source page. |
| Claimant         | The person or entity asserting ownership or authorized representation for a work.                |
| Evidence bundle  | A structured collection of URLs, screenshots, timestamps, hashes, source assets and notes.       |

# Appendix A — Product principle to preserve

**AI FINDS POTENTIAL INFRINGEMENT.  
HUMANS VERIFY IT.  
BRANDSHIELD PREPARES AND MANAGES THE RESPONSE.**

The platform's value is not merely finding similar images. Its value is a dependable, secure and auditable workflow from discovery to evidence to an appropriately authorized request and its outcome.