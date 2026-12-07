import { Router } from "express";
import { z } from "zod";
import { all, get, run } from "../db";
import { nowIso } from "../lib/crypto";
import { badRequest, notFound } from "../lib/errors";
import { parse, clientIp } from "../middleware/http";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { recordAudit } from "../services/audit";
import { liveDiscoveryStatus } from "../services/webDiscovery";

const router = Router();
router.use(requireAuth, requirePlatformAdmin);

async function dynamicProviders() {
  const stored = await all<Record<string, unknown>>("SELECT * FROM provider_health ORDER BY provider");
  const live = liveDiscoveryStatus();
  const byProvider = new Map(stored.map((row) => [String(row.provider), row]));
  byProvider.set("crawl", {
    id: "ph_crawl",
    provider: "crawl",
    label: "Live public-page crawl",
    status: live.crawlAvailable ? "healthy" : "disabled",
    is_mock: 0,
    last_checked_at: nowIso(),
    detail: live.crawlAvailable
      ? "Fetches public seed pages, same-origin links and images. Checks robots.txt, rate-limits requests and applies SSRF protection. Coverage is limited to supplied seeds."
      : "Disabled by deployment configuration (outbound fetch or live discovery).",
  });
  byProvider.set("search", {
    id: "ph_search",
    provider: "search",
    label: `Search API discovery (${live.searchProviderLabel})`,
    status: live.searchAvailable ? "healthy" : "not_configured",
    is_mock: 0,
    last_checked_at: nowIso(),
    detail: live.searchSetupHint,
  });
  return [...byProvider.values()].sort((a, b) => String(a.provider).localeCompare(String(b.provider)));
}

router.get("/overview", async (_req, res) => {
  const counts = {
    tenants: (await get<{ count: number }>("SELECT COUNT(*) AS count FROM tenants"))?.count ?? 0,
    activeTenants:
      (await get<{ count: number }>("SELECT COUNT(*) AS count FROM tenants WHERE status IN ('active','trialing')"))?.count ?? 0,
    users: (await get<{ count: number }>("SELECT COUNT(*) AS count FROM users"))?.count ?? 0,
    brands: (await get<{ count: number }>("SELECT COUNT(*) AS count FROM brands"))?.count ?? 0,
    assets: (await get<{ count: number }>("SELECT COUNT(*) AS count FROM assets"))?.count ?? 0,
    requests: (await get<{ count: number }>("SELECT COUNT(*) AS count FROM takedown_requests"))?.count ?? 0,
    evidence: (await get<{ count: number }>("SELECT COUNT(*) AS count FROM evidence_items"))?.count ?? 0,
    storageBytes:
      (await get<{ total: number }>(
        `SELECT COALESCE((SELECT SUM(size_bytes) FROM asset_versions),0)
              + COALESCE((SELECT SUM(size_bytes) FROM documents),0) AS total`,
      ))?.total ?? 0,
    openAbuse: (await get<{ count: number }>("SELECT COUNT(*) AS count FROM abuse_reports WHERE status IN ('open','reviewing')"))?.count ?? 0,
  };
  const byPlan = await all("SELECT plan_id, COUNT(*) AS count FROM tenants GROUP BY plan_id ORDER BY count DESC");
  const byStatus = await all("SELECT status, COUNT(*) AS count FROM tenants GROUP BY status");
  const requestStatuses = await all("SELECT status, COUNT(*) AS count FROM takedown_requests GROUP BY status");
  const providers = await dynamicProviders();
  const flags = await all("SELECT * FROM feature_flags ORDER BY key");
  const recentActions = await all(
    `SELECT a.id, a.action, a.entity_type, a.created_at, t.name AS tenant_name, a.actor_email
     FROM audit_logs a LEFT JOIN tenants t ON t.id = a.tenant_id
     WHERE a.action NOT LIKE 'auth.login%'
     ORDER BY a.created_at DESC LIMIT 25`,
  );
  res.json({
    counts,
    byPlan,
    byStatus,
    requestStatuses,
    providers,
    flags,
    recentActions,
    note:
      "The platform console shows aggregate operations only. It has no route that opens customer assets, evidence or claimant data.",
  });
});

router.get("/tenants", async (_req, res) => {
  const tenants = await all(
    `SELECT t.id, t.name, t.slug, t.plan_id, t.status, t.trial_ends_at, t.created_at,
       s.status AS subscription_status, s.provider, s.current_period_end,
       (SELECT COUNT(*) FROM memberships m WHERE m.tenant_id = t.id AND m.status = 'active') AS members,
       (SELECT COUNT(*) FROM assets a WHERE a.tenant_id = t.id) AS assets,
       (SELECT COUNT(*) FROM takedown_requests r WHERE r.tenant_id = t.id) AS requests,
       (SELECT COALESCE(SUM(size_bytes),0) FROM asset_versions v WHERE v.tenant_id = t.id) AS asset_bytes
     FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id
     ORDER BY t.created_at DESC`,
  );
  res.json({ tenants });
});

router.patch("/tenants/:id/status", async (req, res, next) => {
  try {
    const body = parse(
      z.object({
        status: z.enum(["active", "trialing", "suspended", "cancelled"]),
        reason: z.string().trim().min(4).max(1000),
      }),
      req.body,
    );
    const tenant = await get<{ id: string; name: string; status: string }>(
      "SELECT id, name, status FROM tenants WHERE id = ?",
      req.params.id,
    );
    if (!tenant) throw notFound("Tenant not found.");
    await run("UPDATE tenants SET status = ?, updated_at = ? WHERE id = ?", body.status, nowIso(), tenant.id);
    if (body.status === "cancelled") {
      await run("UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE tenant_id = ?", nowIso(), tenant.id);
    } else if (body.status === "suspended") {
      await run("UPDATE subscriptions SET status = 'suspended', updated_at = ? WHERE tenant_id = ?", nowIso(), tenant.id);
    } else {
      await run("UPDATE subscriptions SET status = 'active', updated_at = ? WHERE tenant_id = ?", nowIso(), tenant.id);
    }
    await recordAudit({
      tenantId: tenant.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "admin.tenant.status_changed",
      entityType: "tenant",
      entityId: tenant.id,
      metadata: { before: tenant.status, after: body.status, reason: body.reason, platformAdmin: true },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get("/flags", async (_req, res) => {
  res.json({ flags: await all("SELECT * FROM feature_flags ORDER BY key") });
});

router.patch("/flags/:key", async (req, res, next) => {
  try {
    const body = parse(z.object({ enabled: z.boolean() }), req.body);
    const flag = await get<{ key: string; enabled: number }>("SELECT key, enabled FROM feature_flags WHERE key = ?", req.params.key);
    if (!flag) throw notFound("Feature flag not found.");
    await run("UPDATE feature_flags SET enabled = ?, updated_at = ? WHERE key = ?", body.enabled ? 1 : 0, nowIso(), flag.key);
    await recordAudit({
      actor: { id: req.user!.id, email: req.user!.email },
      action: "admin.feature_flag.updated",
      entityType: "feature_flag",
      entityId: flag.key,
      metadata: { before: flag.enabled === 1, after: body.enabled },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get("/providers", async (_req, res) => {
  res.json({ providers: await dynamicProviders() });
});

router.get("/abuse", async (_req, res) => {
  res.json({
    reports: await all(
      `SELECT * FROM abuse_reports ORDER BY CASE status WHEN 'open' THEN 1 WHEN 'reviewing' THEN 2 ELSE 3 END, created_at DESC`,
    ),
  });
});

router.patch("/abuse/:id", async (req, res, next) => {
  try {
    const body = parse(
      z.object({ status: z.enum(["open", "reviewing", "actioned", "dismissed"]) }),
      req.body,
    );
    const report = await get("SELECT id FROM abuse_reports WHERE id = ?", req.params.id);
    if (!report) throw notFound("Abuse report not found.");
    await run("UPDATE abuse_reports SET status = ?, updated_at = ? WHERE id = ?", body.status, nowIso(), req.params.id);
    await recordAudit({
      actor: { id: req.user!.id, email: req.user!.email },
      action: "admin.abuse_report.updated",
      entityType: "abuse_report",
      entityId: req.params.id,
      metadata: { status: body.status },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get("/audit", async (_req, res) => {
  const actions = await all(
    `SELECT action, COUNT(*) AS count FROM audit_logs GROUP BY action ORDER BY count DESC LIMIT 20`,
  );
  const recent = await all(
    `SELECT a.id, a.action, a.entity_type, a.created_at, a.actor_email, t.name AS tenant_name
     FROM audit_logs a LEFT JOIN tenants t ON t.id = a.tenant_id ORDER BY a.created_at DESC LIMIT 100`,
  );
  res.json({
    actions,
    recent,
    note: "Metadata and entity content are intentionally omitted from the platform audit view.",
  });
});

export default router;
