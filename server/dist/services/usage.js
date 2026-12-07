"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listPlans = listPlans;
exports.getPlan = getPlan;
exports.getSubscription = getSubscription;
exports.getLimits = getLimits;
exports.monthStartIso = monthStartIso;
exports.usageSnapshot = usageSnapshot;
exports.recordUsage = recordUsage;
exports.assertCanAddBrand = assertCanAddBrand;
exports.assertCanAddAsset = assertCanAddAsset;
exports.assertStorage = assertStorage;
exports.assertCanAddSeat = assertCanAddSeat;
exports.assertCanAddApprover = assertCanAddApprover;
exports.assertScanCredits = assertScanCredits;
exports.assertScheduledScans = assertScheduledScans;
exports.scanCostForAssetCount = scanCostForAssetCount;
exports.changePlan = changePlan;
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const storage_1 = require("./storage");
const config_1 = require("../config");
const UNLIMITED = {
    brands: 1_000_000,
    assets: 1_000_000,
    seats: 1_000_000,
    scanCreditsPerMonth: 1_000_000_000,
    storageMb: 1_000_000_000,
    retentionDays: 3650,
    approvers: 1_000_000,
    scheduledScans: true,
    reports: true,
};
async function listPlans() {
    return (await (0, db_1.all)("SELECT * FROM plans ORDER BY sort_order ASC")).map((plan) => ({
        ...plan,
        limits: JSON.parse(plan.limits_json),
        features: JSON.parse(plan.features_json),
    }));
}
async function getPlan(planId) {
    const plan = await (0, db_1.get)("SELECT * FROM plans WHERE id = ?", planId);
    if (!plan)
        throw new Error(`Unknown plan ${planId}`);
    return plan;
}
async function getSubscription(tenantId) {
    const sub = await (0, db_1.get)("SELECT * FROM subscriptions WHERE tenant_id = ?", tenantId);
    if (!sub)
        throw new Error(`Missing subscription for tenant ${tenantId}`);
    return sub;
}
async function getLimits(tenantId) {
    // Single-company mode: plan quotas are not enforced.
    if (config_1.config.singleCompany)
        return UNLIMITED;
    const sub = await getSubscription(tenantId);
    return JSON.parse((await getPlan(sub.plan_id)).limits_json);
}
function monthStartIso() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}
async function usageSnapshot(tenantId) {
    const brands = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM brands WHERE tenant_id = ?", tenantId))?.count ?? 0;
    const assets = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM assets WHERE tenant_id = ?", tenantId))?.count ?? 0;
    const seats = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM memberships WHERE tenant_id = ? AND status = 'active'", tenantId))?.count ?? 0;
    const pendingInvites = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM invitations WHERE tenant_id = ? AND accepted_at IS NULL AND expires_at > ?", tenantId, (0, crypto_1.nowIso)()))?.count ?? 0;
    const scanCreditsUsed = (await (0, db_1.get)("SELECT COALESCE(SUM(quantity),0) AS total FROM usage_records WHERE tenant_id = ? AND metric = 'scan_credit' AND created_at >= ?", tenantId, monthStartIso()))?.total ?? 0;
    const storageBytes = await (0, storage_1.tenantStorageBytes)(tenantId);
    const evidenceBytes = (await (0, db_1.get)("SELECT COUNT(*) AS total FROM evidence_items WHERE tenant_id = ?", tenantId))?.total ?? 0;
    const takedowns = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM takedown_requests WHERE tenant_id = ?", tenantId))?.count ?? 0;
    return { brands, assets, seats, pendingInvites, scanCreditsUsed, storageBytes, evidenceBytes, takedowns };
}
async function recordUsage(tenantId, metric, quantity, sourceId, note) {
    await (0, db_1.run)("INSERT INTO usage_records (id, tenant_id, metric, quantity, source_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", (0, crypto_1.newId)("usg"), tenantId, metric, quantity, sourceId ?? null, note ?? null, (0, crypto_1.nowIso)());
}
function checkLimit(used, limit, label, extra) {
    if (limit > 0 && used >= limit) {
        throw (0, errors_1.quotaExceeded)(`Your plan limit for ${label} has been reached. Upgrade the plan or remove unused records to continue.`, { used, limit, ...extra });
    }
}
async function assertCanAddBrand(tenantId) {
    const limits = await getLimits(tenantId);
    const usage = await usageSnapshot(tenantId);
    checkLimit(usage.brands, limits.brands, "brands", { plan: (await getSubscription(tenantId)).plan_id });
}
async function assertCanAddAsset(tenantId, incomingBytes = 0) {
    const limits = await getLimits(tenantId);
    const usage = await usageSnapshot(tenantId);
    checkLimit(usage.assets, limits.assets, "protected assets", { plan: (await getSubscription(tenantId)).plan_id });
    await assertStorage(tenantId, incomingBytes);
}
async function assertStorage(tenantId, incomingBytes) {
    const limits = await getLimits(tenantId);
    const usage = await usageSnapshot(tenantId);
    const nextStorage = usage.storageBytes + incomingBytes;
    if (nextStorage > limits.storageMb * 1024 * 1024) {
        throw (0, errors_1.quotaExceeded)("Your plan storage limit would be exceeded by this upload.", {
            usedBytes: usage.storageBytes,
            limitBytes: limits.storageMb * 1024 * 1024,
        });
    }
}
async function assertCanAddSeat(tenantId) {
    const limits = await getLimits(tenantId);
    const usage = await usageSnapshot(tenantId);
    const used = usage.seats + usage.pendingInvites;
    checkLimit(used, limits.seats, "team seats", { plan: (await getSubscription(tenantId)).plan_id });
}
async function assertCanAddApprover(tenantId) {
    const limits = await getLimits(tenantId);
    const approvers = (await (0, db_1.get)(`SELECT
       (SELECT COUNT(*) FROM memberships WHERE tenant_id = ? AND role = 'legal_approver' AND status = 'active') +
       (SELECT COUNT(*) FROM invitations WHERE tenant_id = ? AND role = 'legal_approver'
          AND accepted_at IS NULL AND expires_at > ?) AS count`, tenantId, tenantId, (0, crypto_1.nowIso)()))?.count ?? 0;
    if (approvers >= limits.approvers) {
        throw (0, errors_1.quotaExceeded)(`Your plan allows ${limits.approvers} legal approver${limits.approvers === 1 ? "" : "s"} including pending invitations. Upgrade to add another.`, { approvers, limit: limits.approvers });
    }
}
async function assertScanCredits(tenantId, cost) {
    const limits = await getLimits(tenantId);
    const usage = await usageSnapshot(tenantId);
    if (usage.scanCreditsUsed + cost > limits.scanCreditsPerMonth) {
        throw (0, errors_1.quotaExceeded)("Not enough scan credits remaining this month on your plan.", {
            used: usage.scanCreditsUsed,
            requested: cost,
            limit: limits.scanCreditsPerMonth,
        });
    }
}
async function assertScheduledScans(tenantId) {
    const limits = await getLimits(tenantId);
    if (!limits.scheduledScans) {
        throw (0, errors_1.quotaExceeded)("Scheduled scans are not included in your plan. Upgrade to Growth or higher.");
    }
}
function scanCostForAssetCount(count) {
    return Math.max(1, Math.ceil(count / 5));
}
async function changePlan(tenantId, planId) {
    const plan = await getPlan(planId);
    const limits = JSON.parse(plan.limits_json);
    const usage = await usageSnapshot(tenantId);
    if (usage.brands > limits.brands || usage.assets > limits.assets || usage.seats > limits.seats) {
        throw (0, errors_1.quotaExceeded)("The selected plan is smaller than your current usage. Remove records or seats before downgrading.", { usage, limits });
    }
    await (0, db_1.run)("UPDATE subscriptions SET plan_id = ?, status = 'active', updated_at = ? WHERE tenant_id = ?", planId, (0, crypto_1.nowIso)(), tenantId);
    await (0, db_1.run)("UPDATE tenants SET plan_id = ?, status = 'active', updated_at = ? WHERE id = ?", planId, (0, crypto_1.nowIso)(), tenantId);
    const periodEnd = new Date();
    periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
    await (0, db_1.run)("UPDATE subscriptions SET current_period_start = ?, current_period_end = ? WHERE tenant_id = ?", (0, crypto_1.nowIso)(), periodEnd.toISOString(), tenantId);
}
//# sourceMappingURL=usage.js.map