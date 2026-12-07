"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const config_1 = require("../config");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const http_1 = require("../middleware/http");
const auth_1 = require("../middleware/auth");
const discovery_1 = require("../services/discovery");
const automation_1 = require("../services/automation");
const webDiscovery_1 = require("../services/webDiscovery");
const searchConfig_1 = require("../services/searchConfig");
const usage_1 = require("../services/usage");
const audit_1 = require("../services/audit");
const router = (0, express_1.Router)();
/** Background automation: the Automatic scanning and Scheduled scans switches, with live status. */
router.get("/automation", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.view"), async (req, res) => {
    res.json(await (0, automation_1.automationStatus)(req.tenant.id));
});
router.put("/automation", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ autoScan: zod_1.z.boolean().optional(), scheduledScans: zod_1.z.boolean().optional() }).refine((value) => value.autoScan !== undefined || value.scheduledScans !== undefined, { message: "Send autoScan and/or scheduledScans." }), req.body);
        if (body.autoScan === true && !config_1.config.autoScanEnabled) {
            throw (0, errors_1.badRequest)("Automatic scanning is disabled on this deployment (AUTO_SCAN_ENABLED=false in the server .env).");
        }
        if (body.scheduledScans === true)
            await (0, usage_1.assertScheduledScans)(req.tenant.id);
        const before = await (0, automation_1.automationStatus)(req.tenant.id);
        await (0, automation_1.setAutomation)(req.tenant.id, body);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "scan.automation.changed",
            entityType: "tenant",
            entityId: req.tenant.id,
            metadata: {
                autoScan: body.autoScan === undefined ? undefined : { from: before.autoScan.enabled, to: body.autoScan },
                scheduledScans: body.scheduledScans === undefined ? undefined : { from: before.scheduledScans.enabled, to: body.scheduledScans },
            },
            ip: (0, http_1.clientIp)(req),
        });
        res.json(await (0, automation_1.automationStatus)(req.tenant.id));
    }
    catch (error) {
        next(error);
    }
});
router.get("/providers", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.view"), async (_req, res) => {
    const resolvedSearch = await (0, searchConfig_1.resolveSearchConfig)(_req.tenant.id);
    const live = (0, webDiscovery_1.liveDiscoveryStatus)(resolvedSearch.runtime);
    const lens = live.searchMode === "lens";
    res.json({
        providers: [
            {
                key: "crawl",
                label: "Live public-page crawl",
                isMock: false,
                live: true,
                available: live.crawlAvailable,
                coverage: "Fetches public pages and images from your seed URLs.",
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
                coverage: "Checks a single page and image URL that you supply.",
                setupHint: "Enter the exact page and image URL.",
            },
        ],
        defaultProvider: live.crawlAvailable ? "crawl" : live.searchAvailable ? "search" : "manual",
        scheduledScansIncluded: (await (0, usage_1.getLimits)(_req.tenant.id)).scheduledScans,
        maxCrawlPages: config_1.config.crawlMaxPages,
        defaultCrawlPages: config_1.config.crawlDefaultPages,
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
const scanSchema = zod_1.z.object({
    brandId: zod_1.z.string().min(3),
    provider: zod_1.z.enum(["manual", "crawl", "search"]),
    assetIds: zod_1.z.array(zod_1.z.string()).max(10000).optional(),
    manualPageUrl: zod_1.z.string().url().max(1000).optional(),
    manualImageUrl: zod_1.z.string().url().max(1000).optional(),
    seedUrls: zod_1.z.array(zod_1.z.string().url().max(1000)).max(5).optional(),
    searchQueries: zod_1.z.array(zod_1.z.string().trim().min(3).max(240)).max(5).optional(),
    maxPages: zod_1.z.number().int().min(1).max(20).optional(),
    mode: zod_1.z.enum(["manual", "scheduled"]).default("manual"),
});
router.post("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(scanSchema, req.body);
        const result = await (0, discovery_1.createAndRunScan)({
            tenantId: req.tenant.id,
            brandId: body.brandId,
            mode: body.mode,
            provider: body.provider,
            actor: { id: req.user.id, email: req.user.email },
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
            scan: await (0, db_1.get)("SELECT * FROM scans WHERE id = ?", result.scanId),
        });
    }
    catch (error) {
        next(error);
    }
});
router.get("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.view"), async (req, res) => {
    const filters = ["s.tenant_id = ?"];
    const params = [req.tenant.id];
    if (req.query.brandId) {
        filters.push("s.brand_id = ?");
        params.push(req.query.brandId);
    }
    if (req.query.status) {
        filters.push("s.status = ?");
        params.push(req.query.status);
    }
    const scans = await (0, db_1.all)(`SELECT s.*, b.brand_name,
       (SELECT COUNT(*) FROM scan_results sr WHERE sr.scan_id = s.id) AS results,
       (SELECT COUNT(*) FROM matches m JOIN scan_results sr ON sr.id = m.scan_result_id WHERE sr.scan_id = s.id) AS matches,
       (SELECT COUNT(*) FROM matches m JOIN scan_results sr ON sr.id = m.scan_result_id
         WHERE sr.scan_id = s.id AND m.review_status = 'pending') AS pending_matches
     FROM scans s JOIN brands b ON b.id = s.brand_id
     WHERE ${filters.join(" AND ")} ORDER BY s.created_at DESC LIMIT 100`, ...params);
    res.json({ scans });
});
router.get("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.view"), async (req, res, next) => {
    try {
        const scan = await (0, db_1.get)(`SELECT s.*, b.brand_name, u.display_name AS created_by_name
       FROM scans s JOIN brands b ON b.id = s.brand_id LEFT JOIN users u ON u.id = s.created_by
       WHERE s.id = ? AND s.tenant_id = ?`, req.params.id, req.tenant.id);
        if (!scan)
            throw (0, errors_1.notFound)("Scan not found.");
        const results = await (0, db_1.all)(`SELECT sr.*,
         (SELECT a.title FROM matches m JOIN assets a ON a.id = m.asset_id WHERE m.scan_result_id = sr.id ORDER BY m.score DESC LIMIT 1) AS asset_title,
         (SELECT m.asset_id FROM matches m WHERE m.scan_result_id = sr.id ORDER BY m.score DESC LIMIT 1) AS matched_asset_id,
         (SELECT COUNT(*) FROM matches m WHERE m.scan_result_id = sr.id) AS match_count,
         (SELECT MAX(score) FROM matches m WHERE m.scan_result_id = sr.id) AS top_score,
         (SELECT priority FROM matches m WHERE m.scan_result_id = sr.id ORDER BY score DESC LIMIT 1) AS top_priority,
         (SELECT id FROM matches m WHERE m.scan_result_id = sr.id ORDER BY score DESC LIMIT 1) AS top_match_id
       FROM scan_results sr
       WHERE sr.scan_id = ? AND sr.tenant_id = ?
       ORDER BY top_score DESC NULLS LAST`, req.params.id, req.tenant.id);
        res.json({
            scan,
            results,
        });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/cancel", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.manage"), async (req, res, next) => {
    try {
        const scan = await (0, db_1.get)("SELECT id, status FROM scans WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant.id);
        if (!scan)
            throw (0, errors_1.notFound)("Scan not found.");
        if (!["queued", "running"].includes(scan.status)) {
            throw (0, errors_1.badRequest)("Only queued or running scans can be cancelled.");
        }
        await (0, db_1.run)("UPDATE scans SET status = 'cancelled', finished_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), scan.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "scan.cancelled",
            entityType: "scan",
            entityId: scan.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
/* -------------------------------- schedules ------------------------------- */
router.get("/schedules/list", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.view"), async (req, res) => {
    const schedules = await (0, db_1.all)(`SELECT s.*, b.brand_name FROM scan_schedules s JOIN brands b ON b.id = s.brand_id
     WHERE s.tenant_id = ? ORDER BY s.created_at DESC`, req.tenant.id);
    res.json({ schedules });
});
router.post("/schedules", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.manage"), async (req, res, next) => {
    try {
        await (0, usage_1.assertScheduledScans)(req.tenant.id);
        const body = (0, http_1.parse)(zod_1.z.object({
            brandId: zod_1.z.string().min(3),
            provider: zod_1.z.enum(["crawl", "search", "manual"]).default("crawl"),
            cadence: zod_1.z.enum(["daily", "weekly"]),
            seedUrls: zod_1.z.array(zod_1.z.string().url().max(1000)).max(5).optional(),
            searchQueries: zod_1.z.array(zod_1.z.string().trim().min(3).max(240)).max(5).optional(),
            maxPages: zod_1.z.number().int().min(1).max(20).optional(),
        }), req.body);
        if (body.provider === "manual") {
            throw (0, errors_1.badRequest)("Manual inspection is for one-off URLs. Choose live crawl or search API for a schedule.");
        }
        const live = (0, webDiscovery_1.liveDiscoveryStatus)();
        const tenantSearch = await (0, searchConfig_1.resolveSearchConfig)(req.tenant.id);
        if (body.provider === "crawl") {
            if (!live.crawlAvailable)
                throw (0, errors_1.badRequest)("Live crawl discovery is disabled on this deployment.");
            if (!body.seedUrls || body.seedUrls.length === 0)
                throw (0, errors_1.badRequest)("Add at least one public seed URL for a crawl schedule.");
        }
        if (body.provider === "search" && !tenantSearch.runtime) {
            throw (0, errors_1.badRequest)(tenantSearch.message || "Internet-wide search discovery is not configured. Connect a provider in Settings → Integrations first.");
        }
        const brand = await (0, db_1.get)("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant.id);
        if (!brand)
            throw (0, errors_1.badRequest)("Select a brand in this organization.");
        const id = (0, crypto_1.newId)("sch");
        const nextRun = (0, discovery_1.scheduleNext)(body.cadence);
        const maxPages = Math.min(config_1.config.crawlMaxPages, Math.max(1, body.maxPages ?? config_1.config.crawlDefaultPages));
        const queryJson = JSON.stringify({
            ...(body.provider === "crawl" ? { seedUrls: body.seedUrls?.slice(0, 5), maxPages } : {}),
            ...(body.provider === "search" ? { searchQueries: body.searchQueries?.slice(0, 5), maxPages } : {}),
        });
        await (0, db_1.run)(`INSERT INTO scan_schedules (id, tenant_id, brand_id, provider, cadence, enabled, next_run_at, created_by, created_at, query_json)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`, id, req.tenant.id, body.brandId, body.provider, body.cadence, nextRun, req.user.id, (0, crypto_1.nowIso)(), queryJson);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "scan.schedule.created",
            entityType: "scan_schedule",
            entityId: id,
            metadata: { brandId: body.brandId, cadence: body.cadence, provider: body.provider, maxPages },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ schedule: await (0, db_1.get)("SELECT * FROM scan_schedules WHERE id = ?", id) });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/schedules/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.manage"), async (req, res, next) => {
    try {
        await (0, usage_1.assertScheduledScans)(req.tenant.id);
        const existing = await (0, db_1.get)("SELECT id, cadence, enabled FROM scan_schedules WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant.id);
        if (!existing)
            throw (0, errors_1.notFound)("Schedule not found.");
        const body = (0, http_1.parse)(zod_1.z.object({ enabled: zod_1.z.boolean().optional(), cadence: zod_1.z.enum(["daily", "weekly"]).optional() }), req.body);
        const cadence = body.cadence ?? existing.cadence;
        await (0, db_1.run)("UPDATE scan_schedules SET enabled = COALESCE(?, enabled), cadence = ?, next_run_at = ? WHERE id = ?", body.enabled === undefined ? null : body.enabled ? 1 : 0, cadence, (0, discovery_1.scheduleNext)(cadence), existing.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "scan.schedule.updated",
            entityType: "scan_schedule",
            entityId: existing.id,
            metadata: { enabled: body.enabled, cadence },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ schedule: await (0, db_1.get)("SELECT * FROM scan_schedules WHERE id = ?", existing.id) });
    }
    catch (error) {
        next(error);
    }
});
router.delete("/schedules/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.manage"), async (req, res, next) => {
    try {
        const existing = await (0, db_1.get)("SELECT id FROM scan_schedules WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant.id);
        if (!existing)
            throw (0, errors_1.notFound)("Schedule not found.");
        await (0, db_1.run)("DELETE FROM scan_schedules WHERE id = ?", req.params.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "scan.schedule.deleted",
            entityType: "scan_schedule",
            entityId: req.params.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.post("/schedules/:id/run", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("scans.manage"), async (req, res, next) => {
    try {
        await (0, usage_1.assertScheduledScans)(req.tenant.id);
        const schedule = await (0, db_1.get)("SELECT id, brand_id, provider, cadence, query_json FROM scan_schedules WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant.id);
        if (!schedule)
            throw (0, errors_1.notFound)("Schedule not found.");
        let query = {};
        try {
            query = JSON.parse(schedule.query_json);
        }
        catch {
            query = {};
        }
        const result = await (0, discovery_1.createAndRunScan)({
            tenantId: req.tenant.id,
            brandId: schedule.brand_id,
            mode: "scheduled",
            provider: schedule.provider,
            actor: { id: req.user.id, email: req.user.email },
            seedUrls: query.seedUrls,
            searchQueries: query.searchQueries,
            maxPages: query.maxPages,
        });
        await (0, db_1.run)("UPDATE scan_schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), (0, discovery_1.scheduleNext)(schedule.cadence), schedule.id);
        res.status(201).json(result);
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=scans.js.map