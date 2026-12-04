import { all, get, run } from "../db";
import { newId, nowIso } from "../lib/crypto";
import { quotaExceeded } from "../lib/errors";
import { tenantStorageBytes } from "./storage";
import { config } from "../config";

const UNLIMITED: PlanLimits = {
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

export interface PlanLimits {
  brands: number;
  assets: number;
  seats: number;
  scanCreditsPerMonth: number;
  storageMb: number;
  retentionDays: number;
  approvers: number;
  scheduledScans: boolean;
  reports: boolean;
}

export interface PlanRow {
  id: string;
  name: string;
  price_monthly_cents: number;
  currency: string;
  limits_json: string;
  features_json: string;
  sort_order: number;
}

export interface SubscriptionRow {
  id: string;
  tenant_id: string;
  plan_id: string;
  status: string;
  provider: string;
  provider_customer_id: string | null;
  current_period_start: string;
  current_period_end: string;
  cancel_at_period_end: number;
  created_at: string;
  updated_at: string;
}

export function listPlans(): (PlanRow & { limits: PlanLimits; features: string[] })[] {
  return all<PlanRow>("SELECT * FROM plans ORDER BY sort_order ASC").map((plan) => ({
    ...plan,
    limits: JSON.parse(plan.limits_json) as PlanLimits,
    features: JSON.parse(plan.features_json) as string[],
  }));
}

export function getPlan(planId: string): PlanRow {
  const plan = get<PlanRow>("SELECT * FROM plans WHERE id = ?", planId);
  if (!plan) throw new Error(`Unknown plan ${planId}`);
  return plan;
}

export function getSubscription(tenantId: string): SubscriptionRow {
  const sub = get<SubscriptionRow>("SELECT * FROM subscriptions WHERE tenant_id = ?", tenantId);
  if (!sub) throw new Error(`Missing subscription for tenant ${tenantId}`);
  return sub;
}

export function getLimits(tenantId: string): PlanLimits {
  // Single-company mode: plan quotas are not enforced.
  if (config.singleCompany) return UNLIMITED;
  const sub = getSubscription(tenantId);
  return JSON.parse(getPlan(sub.plan_id).limits_json) as PlanLimits;
}

export function monthStartIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export interface UsageSnapshot {
  brands: number;
  assets: number;
  seats: number;
  pendingInvites: number;
  scanCreditsUsed: number;
  storageBytes: number;
  evidenceBytes: number;
  takedowns: number;
}

export function usageSnapshot(tenantId: string): UsageSnapshot {
  const brands = get<{ count: number }>("SELECT COUNT(*) AS count FROM brands WHERE tenant_id = ?", tenantId)?.count ?? 0;
  const assets = get<{ count: number }>("SELECT COUNT(*) AS count FROM assets WHERE tenant_id = ?", tenantId)?.count ?? 0;
  const seats = get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM memberships WHERE tenant_id = ? AND status = 'active'",
    tenantId,
  )?.count ?? 0;
  const pendingInvites = get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM invitations WHERE tenant_id = ? AND accepted_at IS NULL AND expires_at > ?",
    tenantId,
    nowIso(),
  )?.count ?? 0;
  const scanCreditsUsed = get<{ total: number }>(
    "SELECT COALESCE(SUM(quantity),0) AS total FROM usage_records WHERE tenant_id = ? AND metric = 'scan_credit' AND created_at >= ?",
    tenantId,
    monthStartIso(),
  )?.total ?? 0;
  const storageBytes = tenantStorageBytes(tenantId);
  const evidenceBytes = get<{ total: number }>(
    "SELECT COUNT(*) AS total FROM evidence_items WHERE tenant_id = ?",
    tenantId,
  )?.total ?? 0;
  const takedowns =
    get<{ count: number }>("SELECT COUNT(*) AS count FROM takedown_requests WHERE tenant_id = ?", tenantId)?.count ?? 0;
  return { brands, assets, seats, pendingInvites, scanCreditsUsed, storageBytes, evidenceBytes, takedowns };
}

export function recordUsage(
  tenantId: string,
  metric: string,
  quantity: number,
  sourceId?: string | null,
  note?: string,
): void {
  run(
    "INSERT INTO usage_records (id, tenant_id, metric, quantity, source_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    newId("usg"),
    tenantId,
    metric,
    quantity,
    sourceId ?? null,
    note ?? null,
    nowIso(),
  );
}

function checkLimit(used: number, limit: number, label: string, extra?: Record<string, unknown>): void {
  if (limit > 0 && used >= limit) {
    throw quotaExceeded(
      `Your plan limit for ${label} has been reached. Upgrade the plan or remove unused records to continue.`,
      { used, limit, ...extra },
    );
  }
}

export function assertCanAddBrand(tenantId: string): void {
  const limits = getLimits(tenantId);
  const usage = usageSnapshot(tenantId);
  checkLimit(usage.brands, limits.brands, "brands", { plan: getSubscription(tenantId).plan_id });
}

export function assertCanAddAsset(tenantId: string, incomingBytes = 0): void {
  const limits = getLimits(tenantId);
  const usage = usageSnapshot(tenantId);
  checkLimit(usage.assets, limits.assets, "protected assets", { plan: getSubscription(tenantId).plan_id });
  assertStorage(tenantId, incomingBytes);
}

export function assertStorage(tenantId: string, incomingBytes: number): void {
  const limits = getLimits(tenantId);
  const usage = usageSnapshot(tenantId);
  const nextStorage = usage.storageBytes + incomingBytes;
  if (nextStorage > limits.storageMb * 1024 * 1024) {
    throw quotaExceeded("Your plan storage limit would be exceeded by this upload.", {
      usedBytes: usage.storageBytes,
      limitBytes: limits.storageMb * 1024 * 1024,
    });
  }
}

export function assertCanAddSeat(tenantId: string): void {
  const limits = getLimits(tenantId);
  const usage = usageSnapshot(tenantId);
  const used = usage.seats + usage.pendingInvites;
  checkLimit(used, limits.seats, "team seats", { plan: getSubscription(tenantId).plan_id });
}

export function assertCanAddApprover(tenantId: string): void {
  const limits = getLimits(tenantId);
  const approvers = get<{ count: number }>(
    `SELECT
       (SELECT COUNT(*) FROM memberships WHERE tenant_id = ? AND role = 'legal_approver' AND status = 'active') +
       (SELECT COUNT(*) FROM invitations WHERE tenant_id = ? AND role = 'legal_approver'
          AND accepted_at IS NULL AND expires_at > ?) AS count`,
    tenantId,
    tenantId,
    nowIso(),
  )?.count ?? 0;
  if (approvers >= limits.approvers) {
    throw quotaExceeded(
      `Your plan allows ${limits.approvers} legal approver${limits.approvers === 1 ? "" : "s"} including pending invitations. Upgrade to add another.`,
      { approvers, limit: limits.approvers },
    );
  }
}

export function assertScanCredits(tenantId: string, cost: number): void {
  const limits = getLimits(tenantId);
  const usage = usageSnapshot(tenantId);
  if (usage.scanCreditsUsed + cost > limits.scanCreditsPerMonth) {
    throw quotaExceeded("Not enough scan credits remaining this month on your plan.", {
      used: usage.scanCreditsUsed,
      requested: cost,
      limit: limits.scanCreditsPerMonth,
    });
  }
}

export function assertScheduledScans(tenantId: string): void {
  const limits = getLimits(tenantId);
  if (!limits.scheduledScans) {
    throw quotaExceeded("Scheduled scans are not included in your plan. Upgrade to Growth or higher.");
  }
}

export function scanCostForAssetCount(count: number): number {
  return Math.max(1, Math.ceil(count / 5));
}

export function changePlan(tenantId: string, planId: string): void {
  const plan = getPlan(planId);
  const limits = JSON.parse(plan.limits_json) as PlanLimits;
  const usage = usageSnapshot(tenantId);
  if (usage.brands > limits.brands || usage.assets > limits.assets || usage.seats > limits.seats) {
    throw quotaExceeded(
      "The selected plan is smaller than your current usage. Remove records or seats before downgrading.",
      { usage, limits },
    );
  }
  run(
    "UPDATE subscriptions SET plan_id = ?, status = 'active', updated_at = ? WHERE tenant_id = ?",
    planId,
    nowIso(),
    tenantId,
  );
  run("UPDATE tenants SET plan_id = ?, status = 'active', updated_at = ? WHERE id = ?", planId, nowIso(), tenantId);
  const periodEnd = new Date();
  periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
  run(
    "UPDATE subscriptions SET current_period_start = ?, current_period_end = ? WHERE tenant_id = ?",
    nowIso(),
    periodEnd.toISOString(),
    tenantId,
  );
}
