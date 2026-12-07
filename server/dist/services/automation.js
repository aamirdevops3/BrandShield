"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAutomation = getAutomation;
exports.setAutomation = setAutomation;
exports.automationStatus = automationStatus;
const db_1 = require("../db");
const config_1 = require("../config");
const crypto_1 = require("../lib/crypto");
const discovery_1 = require("./discovery");
async function readSettings(tenantId) {
    const row = await (0, db_1.get)("SELECT settings_json FROM tenants WHERE id = ?", tenantId);
    try {
        return JSON.parse(row?.settings_json ?? "{}");
    }
    catch {
        return {};
    }
}
async function getAutomation(tenantId) {
    const settings = await readSettings(tenantId);
    return {
        autoScan: settings.autoScanEnabled === true,
        scheduledScans: settings.scheduledScansEnabled !== false,
    };
}
async function setAutomation(tenantId, patch) {
    // Merge into the existing settings so none of the other settings are touched.
    const settings = await readSettings(tenantId);
    if (patch.autoScan !== undefined)
        settings.autoScanEnabled = patch.autoScan;
    if (patch.scheduledScans !== undefined)
        settings.scheduledScansEnabled = patch.scheduledScans;
    await (0, db_1.run)("UPDATE tenants SET settings_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(settings), (0, crypto_1.nowIso)(), tenantId);
    return getAutomation(tenantId);
}
async function automationStatus(tenantId) {
    const switches = await getAutomation(tenantId);
    const last = await (0, db_1.get)(`SELECT status, created_at, query_json FROM scans
     WHERE tenant_id = ? AND mode = 'scheduled' AND provider = 'search' ORDER BY created_at DESC LIMIT 1`, tenantId);
    const brand = await (0, db_1.get)(`SELECT b.id FROM brands b WHERE b.tenant_id = ?
     AND EXISTS (SELECT 1 FROM assets a WHERE a.brand_id = b.id AND a.status = 'ready') ORDER BY b.created_at LIMIT 1`, tenantId);
    const ids = brand ? (await (0, discovery_1.assetsForScan)(tenantId, brand.id)).map((asset) => asset.id) : [];
    let position = 0;
    let lastRunAssets = null;
    if (last) {
        try {
            const searched = JSON.parse(last.query_json).assetIds ?? [];
            lastRunAssets = searched.length;
            const index = searched.length ? ids.indexOf(searched[searched.length - 1]) : -1;
            position = index >= 0 ? index + 1 : 0;
        }
        catch {
            position = 0;
        }
    }
    const intervalMs = config_1.config.autoScanIntervalMinutes * 60_000;
    const due = last ? new Date(last.created_at).getTime() + intervalMs : Date.now();
    const available = config_1.config.autoScanEnabled;
    const enabled = available && switches.autoScan;
    const schedule = await (0, db_1.get)("SELECT COUNT(*) AS count, MIN(next_run_at) AS next FROM scan_schedules WHERE tenant_id = ? AND enabled = 1", tenantId);
    return {
        autoScan: {
            enabled,
            available,
            intervalMinutes: config_1.config.autoScanIntervalMinutes,
            batchSize: config_1.config.autoScanBatchSize,
            running: last?.status === "running" || last?.status === "queued",
            lastRunAt: last?.created_at ?? null,
            lastRunStatus: last?.status ?? null,
            lastRunAssets,
            nextRunAt: enabled ? new Date(Math.max(due, Date.now())).toISOString() : null,
            totalAssets: ids.length,
            position,
        },
        scheduledScans: {
            enabled: switches.scheduledScans,
            schedules: schedule?.count ?? 0,
            nextRunAt: switches.scheduledScans ? (schedule?.next ?? null) : null,
        },
    };
}
//# sourceMappingURL=automation.js.map