# QA and test strategy

## 1. Commands

```bash
npm run typecheck
npm test
npm run build
npm start            # then, in another terminal:
node scripts/smoke.mjs
```

## 2. Automated results (last run)

| Check | Result |
| --- | --- |
| Server TypeScript | Pass |
| Web TypeScript | Pass |
| Web production build | Pass (≈548 KB JS / 44 KB CSS before gzip; single chunk warning only) |
| Server build | Pass |
| Vitest unit + integration + end-to-end API | **48 passed / 48** across 5 files |
| Live smoke checks against built server + seeded DB | **24 passed / 24** |
| Browser UI smoke (Chromium/Edge via playwright-core) | **11 checks passed**, screenshots generated in `screenshots/` |
| Manual live-network crawl verification | Wikipedia seed fetched 3 pages, inspected 17 images (9 usable), produced 2 real candidate matches in ~7s |
| Cross-tenant isolation | Pass (requests, assets, cases, lists, files) |
| Approval gating | Pass (non-assigned approver rejected; partial/wrong-name declarations rejected) |
| Submission honesty | Pass (premature and unconfirmed reference rejected; status transitions verified) |

> The counts above reflect this repository's last verified run on 23 November 2026. Re-run the commands after any change.

## 3. Test files

| File | Coverage |
| --- | --- |
| `server/src/lib/perceptual.test.ts` | Bit counting, Hamming distance, identical/transformed/unrelated scoring, thresholds, signal explanation completeness |
| `server/src/services/google.test.ts` | URL validation/homepage rejection, host classification, package validation errors/warnings, copyright-only routing, declarations, permissions matrix, request transition map |
| `server/src/app.test.ts` | Full API workflow: register/verify → tenant → brand + approved authority → asset upload → mock scan → explainable match → review → case → evidence → request draft → validation → prepare → approval gating → handoff → submission → acknowledged → lock → export → tenant isolation → CSRF → quotas → unverified-account gate + demo resend → encrypted per-tenant search integration and key non-disclosure |
| `server/src/services/webDiscovery.test.ts` | robots.txt groups/wildcards/delays, image candidate extraction (og/lazy/srcset/filters), same-origin link filtering, filename-cleaned search queries, unconfigured search safety |
| `server/src/lib/secrets.test.ts` | search credential AES-GCM round-trip, unique ciphertexts, tamper/empty rejection |
| `scripts/smoke.mjs` | Live built app: health, login, tenant context, reports, queue, seeded requests, handoff does not submit, PDF, file privacy, roles, cross-tenant 404s, admin boundary, SPA serving |
| `scripts/ui-smoke.mjs` | Headless browser smoke of login, dashboard, assets, scan centre live-provider UI, detection detail, case detail, request detail, brand detail, plan settings, responsive navigation, admin console and console/page/500 errors; writes screenshots |

## 4. What is not automated yet

- Live-network scans are not part of the deterministic automated suite (no external network dependency in CI). Run the manual live-crawl script/test against a public page before changing crawler code.
- Browser-driven UI E2E is a smoke suite only (happy-path navigation and visual render checks), not a full Playwright mutation suite.
- TOTP enable/login flow (unit-level algorithm is implemented but not covered by an automated test).
- Notification/outbox delivery assertions and email content snapshots.
- Scheduler execution test (logic exists; not covered).
- PDF text extraction assertions (PDF generation is smoke-tested for a signed URL only).
- CSV cell values (export is exercised manually; escaping helper is simple).
- Load/concurrency testing, AV scanning, SSRF against hostile infrastructure, penetration testing, accessibility audit.
- Recipient form regression tests (external forms change without notice; requires scheduled manual verification).
- Docker image build/run (Docker was unavailable in the development environment; the Dockerfile and Compose file are unverified locally).

## 4a. Dependency status

`npm audit` at the last run reports **3 moderate** advisories from the `archiver` → `readdir-glob` → `minimatch` chain (used only for archive creation; no glob/import is used by this app). The high-severity `sharp` and `zod` advisories identified during development were resolved by upgrading to `sharp 0.35.5`, `zod 4.6.7`, `archiver 8` and `vitest 5`. No high or critical production advisories remain in the audit output. Re-run `npm audit` and review before deployment; do not use `npm audit fix --force` blindly.

## 5. High-value manual QA script

Use the seeded demo (password `DemoPass123!`).

1. **Tenant isolation** — sign in as `owner@northloom.test`; confirm only Northloom data appears. Sign in as Aster owner; confirm Northloom assets/cases are absent.
2. **Asset upload** — upload a JPG/PNG/WebP; verify thumbnail, dimensions, SHA-256, dHash, version. Try a PDF or a 50 MB file and confirm rejection.
3. **Search integration** — go to **Settings → Integrations**, select a provider, enter a test key, save and confirm the key is not displayed. Use **Test connection** and verify provider errors are shown without leaking the key. Clear the integration and confirm Scan Centre returns to **not ready**. Do not use real credentials in shared QA. For SerpAPI, confirm `PUBLIC_BASE_URL` is reachable before running a scan.
4. **Scan** — run a live public-page crawl with a public seed URL (for example a Wikipedia page) and confirm pages fetched, images inspected, real results and coverage. Then run the labelled mock scan and confirm the MOCK badge. Run manual inspection against a public image URL and confirm the private-address error.
5. **Review** — open a pending high-priority match, inspect both images and all signals. Confirm/hide/reason. Verify the audit record. Try a short reason and confirm validation.
6. **Case + evidence** — create a case from a confirmed match, capture evidence, inspect SHA-256, open the snapshot (downloads as text, does not render), export the ZIP and inspect `manifest.json`.
7. **Request validation** — create a draft for Google Search with evidence URLs. Confirm homepage/duplicate/missing-evidence errors block preparation. Edit the package and confirm approval invalidation.
8. **Approval** — sign in as `legal@asterrow.test`; open the ready request. Try approving with one declaration unchecked, then with a wrong typed name, then fully. Confirm status becomes Approved and `submitted_at` is empty.
9. **Handoff** — start guided handoff; confirm the official form link, copyable package, no automated submission. Confirm the status stays Approved until a human records a submission.
10. **Submission** — try `submitted_with_reference` without confirmation/reference (rejected), then record a reference and confirm Submitted. Add acknowledgement/action and confirm the case updates.
11. **Roles** — as `viewer@asterrow.test`, confirm read-only; as `reviewer`, confirm review works but approval is absent; as `manager`, confirm no billing control.
12. **Plan** — as owner, change plan in sandbox; confirm quotas enforce. Attempt a downgrade below usage (blocked). Cancel and confirm read-only behavior; no data is deleted.
13. **Admin** — as `admin@brandshield.test`, confirm aggregate tenant counts, flags, provider health, abuse triage, Google routes and audit; confirm no route opens customer evidence.
14. **Security spot checks** — remove the `X-CSRF` header from a POST (403); access a file URL from another tenant's key with a valid session (404); log out and retry a protected route (401).
15. **Responsive/accessibility** — use 360 px width, keyboard-tab through nav/forms/modals, confirm visible focus and modal Escape close.

## 6. External form regression checklist

Run before each release and periodically in production:

- [ ] Official Google legal-removal URL resolves and the route still matches the label.
- [ ] Declaration wording on the live form is still represented accurately by the local working copy (or the version note is updated).
- [ ] Required fields on the form match the package fields.
- [ ] URL requirements (exact content, no homepages) are unchanged.
- [ ] No CAPTCHA/automation change encourages prohibited workarounds.
- [ ] Admin updates the `google_forms` record and verification timestamp.

## 7. Release gate

Do not represent this as production-ready until the launch gates in `SETUP.md` §11 are met. In particular: licensed discovery sources, evaluated matching, real storage/queue/DB, email/payment providers, malware scanning, retained counsel review and an independent security review.

