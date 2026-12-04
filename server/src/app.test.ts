import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import { config } from "./config";
import { closeDb, get, run, all } from "./db";
import { createAndRunScan } from "./services/discovery";
import { autoTakedownForScan, routeForMatch } from "./services/takedown";

const app = createApp();
const CSRF = { "X-CSRF": "1" };
const PASSWORD = "TestPassword123!";
const storageDir = path.resolve(process.cwd(), "storage-test");

const owner = request.agent(app);
const legal = request.agent(app);
const outsider = request.agent(app);

let tenantId = "";
let brandId = "";
let assetId = "";
let assetThumbKey = "";
let matchId = "";
let requestId = "";
let ownerId = "";
let legalId = "";
let foundUrl = "";

async function registerAndVerify(
  agent: ReturnType<typeof request.agent>,
  email: string,
  displayName: string,
  inviteToken?: string,
) {
  const registration = await agent
    .post("/api/auth/register")
    .set(CSRF)
    .send({ email, password: PASSWORD, displayName, ...(inviteToken ? { inviteToken } : {}) });
  expect(registration.status, JSON.stringify(registration.body)).toBe(201);
  const verifyUrl = registration.body.devVerifyUrl as string;
  expect(verifyUrl).toBeTruthy();
  const token = new URL(verifyUrl).searchParams.get("token");
  const verification = await agent.post("/api/auth/verify-email").set(CSRF).send({ token });
  expect(verification.status).toBe(200);
  return registration.body.user as { id: string; email: string; displayName: string };
}

beforeAll(async () => {
  fs.rmSync(storageDir, { recursive: true, force: true });
  fs.mkdirSync(storageDir, { recursive: true });
});

afterAll(() => {
  closeDb();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

describe("end-to-end tenant workflow", () => {
  it("registers, verifies and creates an isolated organization", async () => {
    const user = await registerAndVerify(owner, "owner@workflow.test", "Willa Owner");
    ownerId = user.id;
    const response = await owner
      .post("/api/tenants")
      .set(CSRF)
      .send({ name: "Workflow Atelier", planId: "growth" });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    tenantId = response.body.tenant.id;
    const current = await owner.get("/api/tenants/current").set("X-Tenant-Id", tenantId);
    expect(current.status).toBe(200);
    expect(current.body.role).toBe("owner");
    expect(current.body.permissions).toContain("requests.prepare");
    expect(current.body.permissions).not.toContain("cases.view");
  });

  it("creates a brand and an approved claimant authority", async () => {
    const brand = await owner
      .post("/api/brands")
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({
        brandName: "Workflow Atelier",
        legalEntity: "Workflow Atelier Ltd",
        country: "United Kingdom",
        website: "https://workflow-atelier.example",
        contactEmail: "owner@workflow.test",
        contactPhone: "+44 20 7000 0000",
        contactAddress: "1 Test Street, London EC1A 1AA, United Kingdom",
        description: "Original womenswear label with in-house photography and textile prints.",
      });
    expect(brand.status, JSON.stringify(brand.body)).toBe(201);
    brandId = brand.body.brand.id;
    const authorization = await owner
      .post(`/api/brands/${brandId}/authorizations`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({
        userId: ownerId,
        authorityType: "copyright_owner",
        registrationReference: "TEST-CR-2026-001",
        validUntil: "2030-12-31",
      });
    expect(authorization.status, JSON.stringify(authorization.body)).toBe(201);
    const approved = await owner
      .patch(`/api/brands/${brandId}/authorizations/${authorization.body.authorization.id}`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ approvalStatus: "approved" });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.authorization.approval_status).toBe("approved");
  });

  it("uploads and fingerprints an asset", async () => {
    const buffer = await sharp({
      create: { width: 800, height: 1000, channels: 3, background: "#d9dfd2" },
    })
      .composite([
        {
          input: Buffer.from(
            `<svg width="800" height="1000" xmlns="http://www.w3.org/2000/svg"><rect x="180" y="160" width="440" height="620" rx="60" fill="#6c8b73"/><circle cx="400" cy="430" r="120" fill="#f2efe8" opacity="0.8"/><text x="400" y="920" text-anchor="middle" font-family="Arial" font-size="36" fill="#23352b">TEST GARMENT</text></svg>`,
          ),
          top: 0,
          left: 0,
        },
      ])
      .jpeg()
      .toBuffer();
    const response = await owner
      .post("/api/assets")
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .field("brandId", brandId)
      .field("title", "Test Linen Overshirt")
      .field("assetType", "product_photo")
      .field("sku", "TEST-001")
      .field("rightsNotes", "Original test asset created in-house.")
      .attach("file", buffer, "test-asset.jpg");
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    assetId = response.body.asset.id;
    assetThumbKey = response.body.asset.thumb_key;
    expect(response.body.asset.status).toBe("ready");
    expect(response.body.asset.dhash).toHaveLength(16);
    expect(response.body.asset.checksum_sha256).toHaveLength(64);
  });

  it("no longer offers or accepts mock discovery through the scan API", async () => {
    const providers = await owner.get("/api/scans/providers").set("X-Tenant-Id", tenantId);
    expect(providers.status).toBe(200);
    expect(providers.body.providers.map((p: any) => p.key)).toEqual(["crawl", "search", "manual"]);
    const rejected = await owner.post("/api/scans").set(CSRF).set("X-Tenant-Id", tenantId).send({ brandId, provider: "mock" });
    expect(rejected.status).toBe(422);
    const schedule = await owner
      .post("/api/scans/schedules")
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ brandId, provider: "mock", cadence: "daily" });
    expect(schedule.status).toBe(422);
  });

  it("produces explainable matches from the internal demo generator (seed data only)", async () => {
    // Fixture data is generated by the service directly; the public API no longer exposes this provider.
    const scan = {
      body: await createAndRunScan({ tenantId, brandId, mode: "manual", provider: "mock", actor: { id: ownerId, email: "owner@workflow.test" } }),
    };
    expect(scan.body.matchCount).toBeGreaterThan(0);
    const scanDetail = await owner.get(`/api/scans/${scan.body.scanId}`).set("X-Tenant-Id", tenantId);
    expect(scanDetail.body.scan.provider_is_mock).toBe(1);
    expect(scanDetail.body.scan.coverage_note).toContain("SIMULATED");
    expect(scanDetail.body.takedown).toBeUndefined();

    // Scan completion must never open a case or prepare a request for a lead.
    const removedBatchRoute = await owner
      .post(`/api/scans/${scan.body.scanId}/takedown`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId);
    expect(removedBatchRoute.status).toBe(404);
    const matches = await owner.get("/api/matches?status=pending&limit=50").set("X-Tenant-Id", tenantId);
    expect(matches.status).toBe(200);
    expect(matches.body.matches.length).toBeGreaterThan(0);
    const best = matches.body.matches[0];
    expect(best.is_mock).toBe(1);
    expect(best.score).toBeGreaterThan(0);
    matchId = best.id;
    foundUrl = best.found_url;
    const detail = await owner.get(`/api/matches/${matchId}`).set("X-Tenant-Id", tenantId);
    expect(detail.status).toBe(200);
    expect(detail.body.match.signals.length).toBeGreaterThanOrEqual(4);
    expect(detail.body.match.signals[0].explanation).toBeTruthy();
  });

  it("invites and onboards a legal approver", async () => {
    const invitation = await owner
      .post("/api/tenants/invitations")
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ email: "legal@workflow.test", role: "legal_approver" });
    expect(invitation.status, JSON.stringify(invitation.body)).toBe(201);
    const inviteToken = new URL(invitation.body.devInviteUrl as string).searchParams.get("token") ?? "";
    const legalUser = await registerAndVerify(legal, "legal@workflow.test", "Legal Tester", inviteToken);
    legalId = legalUser.id;
    const members = await owner.get("/api/tenants/members").set("X-Tenant-Id", tenantId);
    const legalMember = members.body.members.find((member: any) => member.user_id === legalId);
    expect(legalMember.role).toBe("legal_approver");
    const legalCurrent = await legal.get("/api/tenants/current").set("X-Tenant-Id", tenantId);
    expect(legalCurrent.body.role).toBe("legal_approver");
  });

  it("routes detections by score and platform, and keeps Cases and Google out of the API", async () => {
    // One rule: only a 100% match is kept. Not social media -> takedown. Social media -> review. Anything lower -> dropped.
    expect(config.matchMinScore).toBe(100);
    expect(routeForMatch(100, "https://shop.example.com/p/1")).toBe("takedown");
    expect(routeForMatch(100, "https://www.instagram.com/p/abc")).toBe("review");
    expect(routeForMatch(100, "https://m.facebook.com/x")).toBe("review");
    expect(routeForMatch(99, "https://shop.example.com/p/1")).toBe("drop");
    expect(routeForMatch(91, "https://shop.example.com/p/1")).toBe("drop");
    expect(routeForMatch(85, "https://www.tiktok.com/@a/video/1")).toBe("drop");
    expect(routeForMatch(99.9, "https://www.instagram.com/p/abc")).toBe("drop");
    // A search-engine page is never a store, even at 100%.
    expect(routeForMatch(100, "https://www.google.com/goto?url=abc")).toBe("drop");

    const cases = await owner.get("/api/cases").set("X-Tenant-Id", tenantId);
    expect(cases.status).toBe(404);
    const handoff = await owner.post("/api/requests/anything/handoff").set(CSRF).set("X-Tenant-Id", tenantId);
    expect(handoff.status).toBe(404);
  });

  it("sends a reviewed detection to a takedown request, stays pending until Send email is pressed", async () => {
    const config = await owner.get("/api/requests/config").set("X-Tenant-Id", tenantId);
    expect(config.status).toBe(200);
    expect(config.body.emailConfigured).toBe(false);
    expect(config.body.setupHint).toMatch(/not configured/i);

    const sent = await owner
      .post(`/api/matches/${matchId}/takedown`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ decision: "send", reason: "Same garment photograph; no licence found." });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    requestId = sent.body.requestId;
    expect(requestId).toBeTruthy();
    expect(sent.body.emailed).toBeUndefined();

    const pending = await owner.get(`/api/requests/${requestId}`).set("X-Tenant-Id", tenantId);
    expect(pending.body.request.status).toBe("pending");

    // Only the Send email button emails; with SMTP unset the attempt is recorded as failed.
    const pressed = await owner.post(`/api/requests/${requestId}/resend`).set(CSRF).set("X-Tenant-Id", tenantId);
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(200);

    const detail = await owner.get(`/api/requests/${requestId}`).set("X-Tenant-Id", tenantId);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.request.status).toBe("email_failed");
    expect(detail.body.request.match_id).toBe(matchId);
    expect(detail.body.request.email_error).toMatch(/not configured/i);

    const list = await owner.get("/api/requests").set("X-Tenant-Id", tenantId);
    expect(list.body.requests.map((row: any) => row.id)).toContain(requestId);
    expect(list.body.counts.email_failed).toBeGreaterThanOrEqual(1);

    const match = await owner.get(`/api/matches/${matchId}`).set("X-Tenant-Id", tenantId);
    expect(match.body.match.review_status).toBe("confirmed");
    expect(match.body.match.takedown_request_id).toBe(requestId);
  });

  it("cannot send the same detection twice or change its review afterwards", async () => {
    const again = await owner
      .post(`/api/matches/${matchId}/takedown`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ decision: "send", reason: "Second attempt should be refused." });
    expect(again.status).toBe(409);
    const locked = await owner
      .patch(`/api/matches/${matchId}/review`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ status: "false_positive", reason: "Attempt to change after sending." });
    expect(locked.status).toBe(409);
  });

  it("resend reports the missing mail setup clearly and never claims a send", async () => {
    const resend = await owner.post(`/api/requests/${requestId}/resend`).set(CSRF).set("X-Tenant-Id", tenantId);
    expect(resend.status, JSON.stringify(resend.body)).toBe(200);
    expect(resend.body.sent).toBe(false);
    expect(resend.body.error).toMatch(/not configured/i);
    expect(resend.body.request.status).toBe("email_failed");
    const retry = await owner.post("/api/requests/email-pending").set(CSRF).set("X-Tenant-Id", tenantId);
    expect(retry.status, JSON.stringify(retry.body)).toBe(200);
    expect(retry.body.sent).toBe(0);
    expect(retry.body.failed).toBeGreaterThanOrEqual(1);
  });

  it("deletes a takedown request, returns the detection to review, and allows sending it again", async () => {
    const missing = await owner.delete("/api/requests/does-not-exist").set(CSRF).set("X-Tenant-Id", tenantId);
    expect(missing.status).toBe(404);

    const removed = await owner.delete(`/api/requests/${requestId}`).set(CSRF).set("X-Tenant-Id", tenantId);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    const gone = await owner.get(`/api/requests/${requestId}`).set("X-Tenant-Id", tenantId);
    expect(gone.status).toBe(404);
    const match = await owner.get(`/api/matches/${matchId}`).set("X-Tenant-Id", tenantId);
    expect(match.body.match.review_status).toBe("pending");

    const resent = await owner
      .post(`/api/matches/${matchId}/takedown`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ decision: "send", reason: "Re-sent after the request was deleted." });
    expect(resent.status, JSON.stringify(resent.body)).toBe(201);
    requestId = resent.body.requestId;
  });

  it("has on/off switches for automatic and scheduled scanning that persist and are audited", async () => {
    const initial = await owner.get("/api/scans/automation").set("X-Tenant-Id", tenantId);
    expect(initial.status, JSON.stringify(initial.body)).toBe(200);
    expect(initial.body.autoScan.enabled).toBe(false); // automatic scanning is OFF until someone switches it on
    expect(initial.body.scheduledScans.enabled).toBe(true);

    const paused = await owner.put("/api/scans/automation").set(CSRF).set("X-Tenant-Id", tenantId).send({ scheduledScans: false });
    expect(paused.status, JSON.stringify(paused.body)).toBe(200);
    expect(paused.body.scheduledScans.enabled).toBe(false);
    const again = await owner.get("/api/scans/automation").set("X-Tenant-Id", tenantId);
    expect(again.body.scheduledScans.enabled).toBe(false); // persisted
    const resumed = await owner.put("/api/scans/automation").set(CSRF).set("X-Tenant-Id", tenantId).send({ scheduledScans: true });
    expect(resumed.body.scheduledScans.enabled).toBe(true);

    // Automatic scanning can only be switched on when the deployment allows it (AUTO_SCAN_ENABLED).
    const toggled = await owner.put("/api/scans/automation").set(CSRF).set("X-Tenant-Id", tenantId).send({ autoScan: true });
    if (config.autoScanEnabled) {
      expect(toggled.status, JSON.stringify(toggled.body)).toBe(200);
      expect(toggled.body.autoScan.enabled).toBe(true);
      const off = await owner.put("/api/scans/automation").set(CSRF).set("X-Tenant-Id", tenantId).send({ autoScan: false });
      expect(off.body.autoScan.enabled).toBe(false);
    } else {
      expect(toggled.status).toBe(400);
    }
    const empty = await owner.put("/api/scans/automation").set(CSRF).set("X-Tenant-Id", tenantId).send({});
    expect(empty.status).toBe(422);
    const audit = all<{ action: string }>("SELECT action FROM audit_logs WHERE tenant_id = ? AND action = 'scan.automation.changed'", tenantId);
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });

  it("after a scan, only 100% non-social detections become takedown requests; social media stays for review", async () => {
    const scan = get<{ id: string }>("SELECT id FROM scans WHERE tenant_id = ? LIMIT 1", tenantId);
    expect(scan).toBeTruthy();
    const stamp = new Date().toISOString();
    const cases: [string, number, string][] = [
      ["auto-hi-shop", 100, "https://copycat-shop.example.net/p/1"],
      ["auto-hi-social", 100, "https://www.instagram.com/p/abc123"],
      ["auto-mid-shop", 91, "https://other-shop.example.org/p/2"],
      ["auto-edge-shop", 99, "https://edge-shop.example.org/p/3"],
    ];
    for (const [key, score, url] of cases) {
      const host = new URL(url).hostname;
      run(
        `INSERT INTO scan_results (id, tenant_id, scan_id, found_url, domain, page_title, image_url, image_object_key,
           discovered_at, provider_ref, is_mock, raw_json) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 0, '{}')`,
        `res_${key}`, tenantId, scan!.id, url, host, key, stamp, `ref:${key}`,
      );
      run(
        `INSERT INTO matches (id, tenant_id, scan_result_id, asset_id, score, priority, signals_json, model_version,
           review_status, created_at) VALUES (?, ?, ?, ?, ?, 'high', '{}', 'test', 'pending', ?)`,
        `mat_${key}`, tenantId, `res_${key}`, assetId, score, stamp,
      );
    }
    const auto = autoTakedownForScan({ tenantId, scanId: scan!.id, actor: { id: ownerId, email: "owner@workflow.test" } });
    expect(auto.created).toBe(1);
    const created = all<{ match_id: string; source: string }>(
      "SELECT match_id, source FROM takedown_requests WHERE match_id LIKE 'mat_auto-%' ORDER BY match_id",
    );
    expect(created.map((row) => row.match_id)).toEqual(["mat_auto-hi-shop"]);
    expect(created.every((row) => row.source === "auto")).toBe(true);
    // Social media at 100% and non-social 99% / 91% were NOT sent: below 100% is not a match, social media waits for a person.
    for (const key of ["auto-hi-social", "auto-mid-shop", "auto-edge-shop"]) {
      const row = get<{ review_status: string }>("SELECT review_status FROM matches WHERE id = ?", `mat_${key}`);
      expect(row?.review_status).toBe("pending");
      expect(get("SELECT 1 FROM takedown_requests WHERE match_id = ?", `mat_${key}`)).toBeUndefined();
    }
    // Running it again must not duplicate anything.
    const repeat = autoTakedownForScan({ tenantId, scanId: scan!.id, actor: { id: ownerId, email: "owner@workflow.test" } });
    expect(repeat.created).toBe(0);
  });

  it("enforces tenant isolation across reads, files and exports", async () => {
    await registerAndVerify(outsider, "owner@outsider.test", "Outsider Owner");
    const tenant = await outsider.post("/api/tenants").set(CSRF).send({ name: "Outsider Studio", planId: "starter" });
    const otherTenantId = tenant.body.tenant.id;

    const crossRequest = await outsider.get(`/api/requests/${requestId}`).set("X-Tenant-Id", otherTenantId);
    expect(crossRequest.status).toBe(404);
    const crossAsset = await outsider.get(`/api/assets/${assetId}`).set("X-Tenant-Id", otherTenantId);
    expect(crossAsset.status).toBe(404);
    const list = await outsider.get("/api/assets").set("X-Tenant-Id", otherTenantId);
    expect(list.body.assets).toHaveLength(0);
    const noTenantHeader = await outsider.get(`/api/requests/${requestId}`);
    expect(noTenantHeader.status).toBe(401);

    const firstBrand = await outsider
      .post("/api/brands")
      .set(CSRF)
      .set("X-Tenant-Id", otherTenantId)
      .send({ brandName: "Outsider Brand" });
    expect(firstBrand.status).toBe(201);
    const secondBrand = await outsider
      .post("/api/brands")
      .set(CSRF)
      .set("X-Tenant-Id", otherTenantId)
      .send({ brandName: "Outsider Second Brand" });
    expect(secondBrand.status).toBe(403);
    expect(secondBrand.body.error.code).toBe("quota_exceeded");

    const file = await outsider.get(`/api/files/view?key=${encodeURIComponent(assetThumbKey)}`);
    expect(file.status).toBe(404);
    const ownFile = await owner.get(`/api/files/view?key=${encodeURIComponent(assetThumbKey)}`);
    expect(ownFile.status).toBe(200);
    expect(ownFile.headers["content-type"]).toContain("image");
  });

  it("rejects CSRF-less state changes and enforces plan quotas", async () => {
    const noCsrf = await owner.post("/api/brands").set("X-Tenant-Id", tenantId).send({ brandName: "No CSRF" });
    expect(noCsrf.status).toBe(403);

    const plans = await owner.get("/api/billing/subscription").set("X-Tenant-Id", tenantId);
    expect(plans.body.sandbox).toBe(true);
    expect(plans.body.subscription.plan_id).toBe("growth");
    const downgrade = await owner
      .patch("/api/tenants/current")
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ settings: { matchThresholdHigh: 80, matchThresholdMedium: 60 } });
    expect(downgrade.status).toBe(200);
  });

  it("blocks tenant creation until the email is verified and supports the demo resend path", async () => {    const unverified = request.agent(app);
    const registration = await unverified
      .post("/api/auth/register")
      .set(CSRF)
      .send({ email: "unverified@workflow.test", password: PASSWORD, displayName: "Unverified User" });
    expect(registration.status).toBe(201);
    expect(registration.body.user.emailVerifiedAt).toBeNull();

    const blocked = await unverified
      .post("/api/tenants")
      .set(CSRF)
      .send({ name: "Blocked Until Verified", planId: "starter" });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toMatch(/verify your email/i);

    const resend = await unverified.post("/api/auth/resend-verification").set(CSRF);
    expect(resend.status).toBe(200);
    expect(resend.body.devVerifyUrl).toBeTruthy();
    const token = new URL(resend.body.devVerifyUrl).searchParams.get("token");
    const verified = await unverified.post("/api/auth/verify-email").set(CSRF).send({ token });
    expect(verified.status).toBe(200);
    const me = await unverified.get("/api/auth/me");
    expect(me.body.user.emailVerifiedAt).toBeTruthy();

    const allowed = await unverified
      .post("/api/tenants")
      .set(CSRF)
      .send({ name: "Verified Atelier", planId: "starter" });
    expect(allowed.status).toBe(201);
  });

  it("stores per-tenant search credentials encrypted and never returns the key", async () => {
    const secret = "serpapi-test-key-0123456789-do-not-use";
    const saved = await owner
      .put("/api/tenants/current/search-integration")
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ provider: "serpapi", apiKey: secret });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain(secret);
    expect(saved.body.integration.keyConfigured).toBe(true);
    expect(saved.body.integration.available).toBe(true);

    const row = get<{ api_key_encrypted: string }>(
      "SELECT api_key_encrypted FROM search_integrations WHERE tenant_id = ?",
      tenantId,
    );
    expect(row?.api_key_encrypted).toBeTruthy();
    expect(row?.api_key_encrypted).not.toContain(secret);

    const fetched = await owner.get("/api/tenants/current/search-integration").set("X-Tenant-Id", tenantId);
    expect(fetched.status).toBe(200);
    expect(JSON.stringify(fetched.body)).not.toContain(secret);

    const cleared = await owner
      .delete("/api/tenants/current/search-integration")
      .set(CSRF)
      .set("X-Tenant-Id", tenantId);
    expect(cleared.status).toBe(200);
    expect(cleared.body.integration.available).toBe(false);
  });

  it("offers a two-option decision: send to a takedown request, or do not send", async () => {
    const pending = await owner.get("/api/matches?status=pending&limit=50").set("X-Tenant-Id", tenantId);
    expect(pending.body.matches.length).toBeGreaterThanOrEqual(2);
    const [toSend, toSkip] = pending.body.matches;

    const skipped = await owner
      .post(`/api/matches/${toSkip.id}/takedown`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ decision: "skip", reason: "Different garment, only a similar colour." });
    expect(skipped.status, JSON.stringify(skipped.body)).toBe(200);
    const skippedDetail = await owner.get(`/api/matches/${toSkip.id}`).set("X-Tenant-Id", tenantId);
    expect(skippedDetail.body.match.review_status).toBe("false_positive");
    expect(skippedDetail.body.match.takedown_request_id).toBeFalsy();

    const sent = await owner
      .post(`/api/matches/${toSend.id}/takedown`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ decision: "send", reason: "Same photograph, no licence found." });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body.requestId).toBeTruthy();
    const sentDetail = await owner.get(`/api/matches/${toSend.id}`).set("X-Tenant-Id", tenantId);
    expect(sentDetail.body.match.review_status).toBe("confirmed");
    expect(sentDetail.body.match.takedown_request_id).toBe(sent.body.requestId);
    const request = await owner.get(`/api/requests/${sent.body.requestId}`).set("X-Tenant-Id", tenantId);
    expect(["email_failed", "emailed", "pending"]).toContain(request.body.request.status);

    const again = await owner
      .post(`/api/matches/${toSend.id}/takedown`)
      .set(CSRF)
      .set("X-Tenant-Id", tenantId)
      .send({ decision: "send", reason: "Second attempt should be refused." });
    expect(again.status).toBe(409);
  });
});
