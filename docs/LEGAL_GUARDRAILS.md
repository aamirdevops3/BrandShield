# Legal workflow guardrails

This is product guidance for implementation and QA. It is not legal advice and must be reviewed by qualified counsel for each launch market.

## 1. Core principle

> **AI finds potential infringement. Humans verify it. BrandShield prepares and manages the response.**

A candidate match is a similarity lead. It may be a false positive, an authorised resale, a licensed use, a different product, a lawful exception or simple coincidence. BrandShield never labels an AI match as proven infringement.

## 2. Hard rules implemented

1. **No automatic case creation.** Only a human-confirmed detection can enter a case (`POST /cases` rejects others). Scan completion never confirms a detection, opens a case or drafts a request; those actions require an explicit reviewer decision.
2. **No automatic legal declaration.** Approval requires a designated human with the right role, all declarations explicitly affirmed, the exact current declaration version and the approver's typed name.
3. **No automatic submission.** The only final path is a guided handoff to the official form. No submission API, browser automation, private endpoint, credential sharing or CAPTCHA bypass is implemented. Browser autofill and automated submission are disabled flags.
4. **`submitted` requires human confirmation and a reference.** Without a reference the state is `submission_unconfirmed`.
5. **Acknowledgement ≠ action.** `acknowledged`, `action_taken`, `rejected` and `more_information_requested` are recorded separately. A reference number is not proof of removal.
6. **Recipient separation.** Google Search delisting, Google product reporting and host/platform complaints are distinct requests with independent status and outcomes.
7. **Exact URLs required.** Homepages and bare domains are validation errors. Duplicate URLs are errors.
8. **Authority required.** The package must reference an approved claimant authority; an expired authority blocks approval.
9. **Copyright-only composer.** Trademark, counterfeit and other legal bases are rejected with a message that they need a separate process and evidence set.
10. **Warnings stay visible.** Registration references are labelled supporting context, not proof of ownership. Mixed recipients and unlinked assets warn the reviewer.
11. **Edits invalidate approval.** Changing a prepared or approved package resets it to draft; the approver must review again.
12. **Locks protect submitted requests.** A detection supporting an approved/submitted/active request cannot be silently re-reviewed.

## 3. Discovery guardrails

- Live crawling must respect `robots.txt`, per-host crawl delays and rate limits. Do not bypass authentication, paywalls, CAPTCHAs or access controls.
- Crawl only public pages. Private/internal addresses are blocked by the SSRF guard, and redirects are re-validated.
- Do not scrape search-engine result HTML. Internet-wide search must use a configured official/licensed API (Serper.dev, SearchAPI.io, SerpAPI, Bing or Google Programmable Search), subject to its terms and quotas.
- Coverage must be described truthfully: a crawl covers the supplied seeds and same-origin links; a search covers provider results, not the whole internet.
- Mock discovery must remain visibly labelled and must never be described as a real internet finding.
- Do not automatically contact alleged infringers or send notices based solely on scan output.

## 4. Google route handling

- **Search delisting:** report exact source content URLs that appear in Search results. The URLs do not have to be on google.com. Delisting does not remove the source page.
- **Google product:** report content inside the relevant Google product (YouTube, Blogger, etc.) through that product's legal route.
- **Host/platform:** contact the host's published abuse/legal channel. This is not Google, and a Google outcome does not shut down the host.
- The admin console stores configurable official URLs and instructions with verification metadata. Administrators must periodically re-check the live form because wording and routes change.

## 5. Declaration handling

- The local declaration text is a **working copy** with a version identifier (`brandshield-google-copyright-working-copy/2026-11`). It is shown as a checklist, not as the authoritative form.
- The UI tells the approver to read the declarations on the official form at submission time.
- The approval record stores declaration IDs, text snapshot, version, approver, timestamp and IP. A mismatch in version blocks approval.
- The approver must type their full account display name; a mismatch blocks approval.
- Rejection requires notes.

## 6. Evidence rules

- Capture only what can be lawfully and technically collected.
- Mock evidence is explicitly labelled and never represented as a real internet capture.
- Real evidence is a server-side HTTP snapshot with a timestamp, status, method, limitations and SHA-256. It is not a browser screenshot; dynamic content may be incomplete.
- Evidence HTML is never rendered on the application origin.
- Exports include a manifest with hashes and limitations. A hash supports integrity checking; it does not certify truth or ownership.
- Do not edit, recompress or fabricate evidence. If a page changes, capture again rather than altering the prior snapshot.

## 7. Language and UX restrictions

- Use "candidate match", "lead", "confirmed for investigation" — never "guilty", "criminal", "confirmed thief" or "proven infringement".
- Never say a request will remove content, shut down a site or guarantee delisting.
- Distinguish "prepared", "approved", "handed off", "submitted", "unconfirmed", "acknowledged" and "action taken" in every status display and export.
- Do not imply that a similarity score is a legal conclusion or that BrandShield provides legal advice.
- Show mock/sandbox states visibly; never disguise them as live.

## 8. Pre-launch legal checklist

- [ ] Counsel reviews copyright/trademark workflows, declarations, notice content and evidence standards for each market.
- [ ] Terms, privacy notice, DPA, acceptable-use and takedown-workflow disclaimer are published.
- [ ] Retention periods, legal hold, deletion and data-export procedures are approved and implemented.
- [ ] Customer onboarding confirms authority to upload/process assets and prohibits abusive notices.
- [ ] Correction/retraction and counter-notice handling is documented and staffed.
- [ ] Official form URLs and instructions are verified by an administrator and given a review cadence.
- [ ] Support access policy is defined (time-limited, tenant-visible, audited) before any such access is built.
- [ ] Provider terms (discovery, storage, email, payments) are reviewed for compliance in launch countries.
- [ ] No feature enables automated declarations, CAPTCHA bypass, rate-limit evasion or hidden endpoints.
- [ ] Incident response covers wrongful notices, data exposure and evidence integrity failures.

## 9. What the product deliberately does not decide

Ownership, validity, copyrightability, fair use/fair dealing, trademark likelihood of confusion, counterfeit status, jurisdiction, liability, or the appropriate legal remedy. Those are human/counsel decisions. The platform records the human's decision and the supporting material; it does not make the decision.

