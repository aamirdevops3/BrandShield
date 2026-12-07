"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runDueSchedules = runDueSchedules;
exports.nextAssetBatch = nextAssetBatch;
exports.runAutoScans = runAutoScans;
exports.startScheduler = startScheduler;
exports.stopScheduler = stopScheduler;
exports.schedulerStatus = schedulerStatus;
const db_1 = require("../db");
const config_1 = require("../config");
const searchConfig_1 = require("./searchConfig");
const automation_1 = require("./automation");
const crypto_1 = require("../lib/crypto");
const discovery_1 = require("./discovery");
let timer = null;
let running = false;
async function runDueSchedules() {
    if (running)
        return 0;
    running = true;
    let executed = 0;
    try {
        const dueAll = await (0, db_1.all)(`SELECT id, tenant_id, brand_id, provider, cadence, created_by, query_json FROM scan_schedules
       WHERE enabled = 1 AND next_run_at <= ?
       ORDER BY next_run_at LIMIT 50`, (0, crypto_1.nowIso)());
        // The Scheduled scans switch pauses a company's schedules without touching them; they resume where they were.
        const due = [];
        for (const schedule of dueAll) {
            if (due.length >= 5)
                break;
            if ((await (0, automation_1.getAutomation)(schedule.tenant_id)).scheduledScans)
                due.push(schedule);
        }
        for (const schedule of due) {
            try {
                let query = {};
                try {
                    query = JSON.parse(schedule.query_json);
                }
                catch {
                    query = {};
                }
                await (0, discovery_1.createAndRunScan)({
                    tenantId: schedule.tenant_id,
                    brandId: schedule.brand_id,
                    mode: "scheduled",
                    provider: schedule.provider,
                    actor: { id: schedule.created_by, email: "scheduler@brandshield.local" },
                    seedUrls: query.seedUrls,
                    searchQueries: query.searchQueries,
                    maxPages: query.maxPages,
                });
                await (0, db_1.run)("UPDATE scan_schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), (0, discovery_1.scheduleNext)(schedule.cadence), schedule.id);
                executed += 1;
            }
            catch (error) {
                const message = error instanceof Error ? error.message : "Unknown scheduler error";
                console.error(JSON.stringify({
                    level: "warn",
                    component: "scheduler",
                    scheduleId: schedule.id,
                    message,
                }));
                await (0, db_1.run)("UPDATE scan_schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), (0, discovery_1.scheduleNext)("daily"), schedule.id);
                await (0, db_1.run)(`INSERT INTO audit_logs (id, tenant_id, actor_email, action, entity_type, entity_id, metadata_json, created_at)
           VALUES (?, ?, 'scheduler@brandshield.local', 'scan.schedule.failed', 'scan_schedule', ?, ?, ?)`, (0, crypto_1.newId)("aud"), schedule.tenant_id, schedule.id, JSON.stringify({ error: message.slice(0, 500) }), (0, crypto_1.nowIso)());
            }
        }
        return executed;
    }
    finally {
        running = false;
    }
}
let autoRunning = false;
/** The next AUTO_SCAN_BATCH_SIZE asset ids after the last one the previous automatic run searched (wraps around). */
function nextAssetBatch(allIds, previousQueryJson, size = config_1.config.autoScanBatchSize) {
    if (allIds.length === 0)
        return [];
    let start = 0;
    try {
        const previous = JSON.parse(previousQueryJson ?? "{}").assetIds ?? [];
        const lastSearched = previous[previous.length - 1];
        const index = lastSearched ? allIds.indexOf(lastSearched) : -1;
        if (index >= 0)
            start = (index + 1) % allIds.length;
    }
    catch {
        start = 0;
    }
    const count = Math.min(size, allIds.length);
    return Array.from({ length: count }, (_, offset) => allIds[(start + offset) % allIds.length]);
}
/**
 * Automatic monitoring in rotating batches. Every interval (default 5 minutes) each brand's NEXT batch of ready assets
 * (AUTO_SCAN_BATCH_SIZE) is searched, continuing after the last asset of the previous automatic run and wrapping
 * around, so the whole catalogue is covered over time at a predictable provider cost. A run still in progress is
 * never overlapped, and a failed run waits for the next interval (the search provider is billed per request).
 * Each run is a normal scan, so results are scored and routed exactly like a manual scan.
 */
async function runAutoScans() {
    if (!config_1.config.autoScanEnabled || autoRunning)
        return 0;
    autoRunning = true;
    let started = 0;
    try {
        const brands = await (0, db_1.all)(`SELECT b.id, b.tenant_id, b.brand_name FROM brands b
       WHERE EXISTS (SELECT 1 FROM assets a WHERE a.brand_id = b.id AND a.status = 'ready')
       ORDER BY b.created_at`);
        const cutoff = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
        for (const brand of brands) {
            try {
                if (!(await (0, automation_1.getAutomation)(brand.tenant_id)).autoScan)
                    continue; // switched off in Scan Center
                if (!(await (0, searchConfig_1.resolveSearchConfig)(brand.tenant_id)).runtime)
                    continue; // no search provider connected for this company
                const last = await (0, db_1.get)("SELECT status, created_at, query_json FROM scans WHERE brand_id = ? AND mode = 'scheduled' AND provider = 'search' ORDER BY created_at DESC LIMIT 1", brand.id);
                if (last && (last.status === "running" || last.status === "queued"))
                    continue;
                if (last && last.created_at > cutoff(config_1.config.autoScanIntervalMinutes))
                    continue;
                const actor = await (0, db_1.get)(`SELECT u.id, u.email FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.tenant_id = ? AND m.status = 'active' ORDER BY (m.role = 'owner') DESC, m.created_at LIMIT 1`, brand.tenant_id);
                if (!actor)
                    continue;
                const batch = nextAssetBatch((await (0, discovery_1.assetsForScan)(brand.tenant_id, brand.id)).map((asset) => asset.id), last?.query_json);
                if (batch.length === 0)
                    continue;
                await (0, discovery_1.createAndRunScan)({ tenantId: brand.tenant_id, brandId: brand.id, mode: "scheduled", provider: "search", actor, assetIds: batch });
                started += 1;
            }
            catch (error) {
                console.error(JSON.stringify({
                    level: "warn",
                    component: "auto-scan",
                    brandId: brand.id,
                    message: error instanceof Error ? error.message.slice(0, 300) : "Automatic scan failed",
                }));
            }
        }
        return started;
    }
    finally {
        autoRunning = false;
    }
}
function startScheduler(intervalMs = 60_000) {
    if (timer)
        return;
    timer = setInterval(() => {
        void runDueSchedules().catch((error) => {
            console.error(JSON.stringify({ level: "error", component: "scheduler", message: String(error) }));
        });
        void runAutoScans().catch((error) => {
            console.error(JSON.stringify({ level: "error", component: "auto-scan", message: String(error) }));
        });
    }, intervalMs);
    timer.unref?.();
}
function stopScheduler() {
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}
async function schedulerStatus() {
    const flag = await (0, db_1.get)("SELECT enabled FROM feature_flags WHERE key = 'scheduled_scans'");
    const schedules = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM scan_schedules WHERE enabled = 1"))?.count ?? 0;
    const next = (await (0, db_1.get)("SELECT next_run_at FROM scan_schedules WHERE enabled = 1 ORDER BY next_run_at LIMIT 1"))?.next_run_at;
    return { enabled: Boolean(flag?.enabled), schedules, next: next ?? null };
}
//# sourceMappingURL=scheduler.js.map