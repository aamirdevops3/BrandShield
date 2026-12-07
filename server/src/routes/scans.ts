import { Router } from "express";
import { z } from "zod";
import { config } from "../config";
import { all, get, run } from "../db";
import { newId, nowIso } from "../lib/crypto";
import { badRequest, notFound } from "../lib/errors";
import { parse, clientIp } from "../middleware/http";
import { requireAuth, requirePermission, requireTenant } from "../middleware/auth";
import { createAndRunScan, scheduleNext, type DiscoveryProvider } from "../services/discovery";
import { automationStatus, setAutomation } from "../services/automation";
import { liveDiscoveryStatus } from "../services/webDiscovery";
import { resolveSearchConfig } from "../services/searchConfig";
import { assertScheduledScans, getLimits } from "../services/usage";
import { recordAudit } from "../services/audit";

const router = Router();

/** Background automation: the Automatic scanning and Scheduled scans switches, with live status. */
router.get("/automation", requireAuth, requireTenant, requirePermission("scans.view"), async (req, res) => {
  res.json(await automationStatus(req.tenant!.id));
});

router.put("/automation", requireAuth, requireTenant, requirePermission("scans.manage"), async (req, res, next) => {
  try {
    const body = parse(
      z.object({ autoScan: z.boolean().optional(), scheduledScans: z.boolean().optional() }).refine(
        (value) => value.autoScan !== undefined || value.scheduledScans !== undefined,
        { message: "Send autoScan and/or scheduledScans." },
      ),
      req.body,
    );
    if (body.autoScan === true && !config.autoScanEnabled) {
      throw badRequest("Automatic scanning is disabled on this deployment (AUTO_SCAN_ENABLED=false in the server .env).");
    }
    if (body.scheduledScans === true) await assertScheduledScans(req.tenant!.id);
    const before = await automationStatus(req.tenant!.id);
    await setAutomation(req.tenant!.id, body);
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "scan.automation.changed",
      entityType: "tenant",
      entityId: req.tenant!.id,
      metadata: {
        autoScan: body.autoScan === undefined ? undefined : { from: before.autoScan.enabled, to: body.autoScan },
        scheduledScans: body.scheduledScans === undefined ? undefined : { from: before.scheduledScans.enabled, to: body.scheduledScans },
      },
      ip: clientIp(req),
    });
    res.json(await automationStatus(req.tenant!.id));
  } catch (error) {
    next(error);
  }
});

router.get("/providers", requireAuth, requireTenant, requirePermission("scans.view"), async (_req, res) => {
  const resolvedSearch = await resolveSearchConfig(_req.tenant!.id);
  const live = liveDiscoveryStatus(resolvedSearch.runtime);
  const lens = live.searchMode === "lens";
  res.json({
    providers: [
      {
        key: "crawl",
        label: "Live public-page crawl",
        isMock: false,
        live: true,
        available: live.crawlAvailable,
        coverage:
          "Fetches public pages and images from your seed URLs.",
        setupHint: live.outboundFetchEnabled
          ? live.crawlEnabled
            ? "Provide one or more public seed URLs, such as a marketplace search page or a suspect listing."
            : "Live discovery is disabled by the deployment (ENABLE_LIVE_DISCOVERY=false)."
          : "Outbound fetching is disabled by the deployment (ENABLE_OUTBOUND_FETCH=false).",
      },
      {
        key: "search",
        label: "Search API Discovery",
        isMock: false,
        live: true,
        available: live.searchAvailable,
        coverage: lens
          ? "Finds visual matches of your assets through Google Lens (Serper.dev, then SearchAPI.io, then SerpAPI when one is exhausted)."
          : "Finds matching images through brand and product searches.",
        setupHint: live.searchAvailable ? resolvedSearch.message : live.searchSetupHint,
      },
      {
        key: "manual",
        label: "Manual Search",
        isMock: false,
        live: true,
        available: live.outboundFetchEnabled,
        coverage:
          "Checks a single page and image URL that you supply.",
        setupHint: "Enter the exact page and image URL.",
      },
    ],
    defaultProvider: live.crawlAvailable ? "crawl" : live.searchAvailable ? "search" : "manual",
    scheduledScansIncluded: (await getLimits(_req.tenant!.id)).scheduledScans,
    maxCrawlPages: config.crawlMaxPages,
    defaultCrawlPages: config.crawlDefaultPages,
    liveDiscovery: live,
    searchIntegration: {
      source: resolvedSearch.source,
      provider: resolvedSearch.provider,
      keyConfigured: resolvedSearch.keyConfigured,
      keyError: resolvedSearch.keyError,
      updatedAt: resolvedSearch.updatedAt,
      message: resolvedSearch.message,
    },
  });
});

const scanSchema = z.object({
  brandId: z.string().min(3),
  provider: z.enum(["manual", "crawl", "search"]),
  assetIds: z.array(z.string()).max(10000).optional(),
  manualPageUrl: z.string().url().max(1000).optional(),
  manualImageUrl: z.string().url().max(1000).optional(),
  seedUrls: z.array(z.string().url().max(1000)).max(5).optional(),
  searchQueries: z.array(z.string().trim().min(3).max(240)).max(5).optional(),
  maxPages: z.number().int().min(1).max(20).optional(),
  mode: z.enum(["manual", "scheduled"]).default("manual"),
});

router.post("/", requireAuth, requireTenant, requirePermission("scans.manage"), async (req, res, next) => {
  try {
    const body = parse(scanSchema, req.body);
    const result = await createAndRunScan({
      tenantId: req.tenant!.id,
      brandId: body.brandId,
      mode: body.mode,
      provider: body.provider,
      actor: { id: req.user!.id, email: req.user!.email },
      assetIds: body.assetIds,
      manualPageUrl: body.manualPageUrl,
      manualImageUrl: body.manualImageUrl,
      seedUrls: body.seedUrls,
      searchQueries: body.searchQueries,
      maxPages: body.maxPages,
    });
    res.status(201).json({
      scanId: result.scanId,
      matchCount: result.matchCount,
      scan: await get("SELECT * FROM scans WHERE id = ?", result.scanId),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/", requireAuth, requireTenant, requirePermission("scans.view"), async (req, res) => {
  const filters = ["s.tenant_id = ?"];
  const params: (string | number)[] = [req.tenant!.id];
  if (req.query.brandId) {
    filters.push("s.brand_id = ?");
    params.push(req.query.brandId as string);
  }
  if (req.query.status) {
    filters.push("s.status = ?");
    params.push(req.query.status as string);
  }
  const scans = await all(
    `SELECT s.*, b.brand_name,
       (SELECT COUNT(*) FROM scan_results sr WHERE sr.scan_id = s.id) AS results,
       (SELECT COUNT(*) FROM matches m JOIN scan_results sr ON sr.id = m.scan_result_id WHERE sr.scan_id = s.id) AS matches,
       (SELECT COUNT(*) FROM matches m JOIN scan_results sr ON sr.id = m.scan_result_id
         WHERE sr.scan_id = s.id AND m.review_status = 'pending') AS pending_matches
     FROM scans s JOIN brands b ON b.id = s.brand_id
     WHERE ${filters.join(" AND ")} ORDER BY s.created_at DESC LIMIT 100`,
    ...params,
  );
  res.json({ scans });
});

router.get("/:id", requireAuth, requireTenant, requirePermission("scans.view"), async (req, res, next) => {
  try {
    const scan = await get<Record<string, unknown>>(
      `SELECT s.*, b.brand_name, u.display_name AS created_by_name
       FROM scans s JOIN brands b ON b.id = s.brand_id LEFT JOIN users u ON u.id = s.created_by
       WHERE s.id = ? AND s.tenant_id = ?`,
      req.params.id,
      req.tenant!.id,
    );
    if (!scan) throw notFound("Scan not found.");
    const results = await all(
      `SELECT sr.*,
         (SELECT a.title FROM matches m JOIN assets a ON a.id = m.asset_id WHERE m.scan_result_id = sr.id ORDER BY m.score DESC LIMIT 1) AS asset_title,
         (SELECT m.asset_id FROM matches m WHERE m.scan_result_id = sr.id ORDER BY m.score DESC LIMIT 1) AS matched_asset_id,
         (SELECT COUNT(*) FROM matches m WHERE m.scan_result_id = sr.id) AS match_count,
         (SELECT MAX(score) FROM matches m WHERE m.scan_result_id = sr.id) AS top_score,
         (SELECT priority FROM matches m WHERE m.scan_result_id = sr.id ORDER BY score DESC LIMIT 1) AS top_priority,
         (SELECT id FROM matches m WHERE m.scan_result_id = sr.id ORDER BY score DESC LIMIT 1) AS top_match_id
       FROM scan_results sr
       WHERE sr.scan_id = ? AND sr.tenant_id = ?
       ORDER BY top_score DESC NULLS LAST`,
      req.params.id,
      req.tenant!.id,
    );
    res.json({
      scan,
      results,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/cancel", requireAuth, requireTenant, requirePermission("scans.manage"), async (req, res, next) => {
  try {
    const scan = await get<{ id: string; status: string }>(
      "SELECT id, status FROM scans WHERE id = ? AND tenant_id = ?",
      req.params.id,
      req.tenant!.id,
    );
    if (!scan) throw notFound("Scan not found.");
    if (!["queued", "running"].includes(scan.status)) {
      throw badRequest("Only queued or running scans can be cancelled.");
    }
    await run("UPDATE scans SET status = 'cancelled', finished_at = ? WHERE id = ?", nowIso(), scan.id);
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "scan.cancelled",
      entityType: "scan",
      entityId: scan.id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/* -------------------------------- schedules ------------------------------- */

router.get("/schedules/list", requireAuth, requireTenant, requirePermission("scans.view"), async (req, res) => {
  const schedules = await all(
    `SELECT s.*, b.brand_name FROM scan_schedules s JOIN brands b ON b.id = s.brand_id
     WHERE s.tenant_id = ? ORDER BY s.created_at DESC`,
    req.tenant!.id,
  );
  res.json({ schedules });
});

router.post("/schedules", requireAuth, requireTenant, requirePermission("scans.manage"), async (req, res, next) => {
  try {
    await assertScheduledScans(req.tenant!.id);
    const body = parse(
      z.object({
        brandId: z.string().min(3),
        provider: z.enum(["crawl", "search", "manual"]).default("crawl"),
        cadence: z.enum(["daily", "weekly"]),
        seedUrls: z.array(z.string().url().max(1000)).max(5).optional(),
        searchQueries: z.array(z.string().trim().min(3).max(240)).max(5).optional(),
        maxPages: z.number().int().min(1).max(20).optional(),
      }),
      req.body,
    );
    if (body.provider === "manual") {
      throw badRequest("Manual inspection is for one-off URLs. Choose live crawl or search API for a schedule.");
    }
    const live = liveDiscoveryStatus();
    const tenantSearch = await resolveSearchConfig(req.tenant!.id);
    if (body.provider === "crawl") {
      if (!live.crawlAvailable) throw badRequest("Live crawl discovery is disabled on this deployment.");
      if (!body.seedUrls || body.seedUrls.length === 0) throw badRequest("Add at least one public seed URL for a crawl schedule.");
    }
    if (body.provider === "search" && !tenantSearch.runtime) {
      throw badRequest(tenantSearch.message || "Internet-wide search discovery is not configured. Connect a provider in Settings → Integrations first.");
    }
    const brand = await get("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant!.id);
    if (!brand) throw badRequest("Select a brand in this organization.");
    const id = newId("sch");
    const nextRun = scheduleNext(body.cadence);
    const maxPages = Math.min(config.crawlMaxPages, Math.max(1, body.maxPages ?? config.crawlDefaultPages));
    const queryJson = JSON.stringify({
      ...(body.provider === "crawl" ? { seedUrls: body.seedUrls?.slice(0, 5), maxPages } : {}),
      ...(body.provider === "search" ? { searchQueries: body.searchQueries?.slice(0, 5), maxPages } : {}),
    });
    await run(
      `INSERT INTO scan_schedules (id, tenant_id, brand_id, provider, cadence, enabled, next_run_at, created_by, created_at, query_json)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      id,
      req.tenant!.id,
      body.brandId,
      body.provider,
      body.cadence,
      nextRun,
      req.user!.id,
      nowIso(),
      queryJson,
    );
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "scan.schedule.created",
      entityType: "scan_schedule",
      entityId: id,
      metadata: { brandId: body.brandId, cadence: body.cadence, provider: body.provider, maxPages },
      ip: clientIp(req),
    });
    res.status(201).json({ schedule: await get("SELECT * FROM scan_schedules WHERE id = ?", id) });
  } catch (error) {
    next(error);
  }
});

router.patch("/schedules/:id", requireAuth, requireTenant, requirePermission("scans.manage"), async (req, res, next) => {
  try {
    await assertScheduledScans(req.tenant!.id);
    const existing = await get<{ id: string; cadence: string; enabled: number }>(
      "SELECT id, cadence, enabled FROM scan_schedules WHERE id = ? AND tenant_id = ?",
      req.params.id,
      req.tenant!.id,
    );
    if (!existing) throw notFound("Schedule not found.");
    const body = parse(z.object({ enabled: z.boolean().optional(), cadence: z.enum(["daily", "weekly"]).optional() }), req.body);
    const cadence = body.cadence ?? existing.cadence;
    await run(
      "UPDATE scan_schedules SET enabled = COALESCE(?, enabled), cadence = ?, next_run_at = ? WHERE id = ?",
      body.enabled === undefined ? null : body.enabled ? 1 : 0,
      cadence,
      scheduleNext(cadence as "daily" | "weekly"),
      existing.id,
    );
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "scan.schedule.updated",
      entityType: "scan_schedule",
      entityId: existing.id,
      metadata: { enabled: body.enabled, cadence },
      ip: clientIp(req),
    });
    res.json({ schedule: await get("SELECT * FROM scan_schedules WHERE id = ?", existing.id) });
  } catch (error) {
    next(error);
  }
});

router.delete("/schedules/:id", requireAuth, requireTenant, requirePermission("scans.manage"), async (req, res, next) => {
  try {
    const existing = await get("SELECT id FROM scan_schedules WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant!.id);
    if (!existing) throw notFound("Schedule not found.");
    await run("DELETE FROM scan_schedules WHERE id = ?", req.params.id);
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "scan.schedule.deleted",
      entityType: "scan_schedule",
      entityId: req.params.id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/schedules/:id/run", requireAuth, requireTenant, requirePermission("scans.manage"), async (req, res, next) => {
  try {
    await assertScheduledScans(req.tenant!.id);
    const schedule = await get<{
      id: string;
      brand_id: string;
      provider: DiscoveryProvider;
      cadence: string;
      query_json: string;
    }>(
      "SELECT id, brand_id, provider, cadence, query_json FROM scan_schedules WHERE id = ? AND tenant_id = ?",
      req.params.id,
      req.tenant!.id,
    );
    if (!schedule) throw notFound("Schedule not found.");
    let query: { seedUrls?: string[]; searchQueries?: string[]; maxPages?: number } = {};
    try {
      query = JSON.parse(schedule.query_json) as typeof query;
    } catch {
      query = {};
    }
    const result = await createAndRunScan({
      tenantId: req.tenant!.id,
      brandId: schedule.brand_id,
      mode: "scheduled",
      provider: schedule.provider,
      actor: { id: req.user!.id, email: req.user!.email },
      seedUrls: query.seedUrls,
      searchQueries: query.searchQueries,
      maxPages: query.maxPages,
    });
    await run(
      "UPDATE scan_schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?",
      nowIso(),
      scheduleNext(schedule.cadence as "daily" | "weekly"),
      schedule.id,
    );
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

export default router;
