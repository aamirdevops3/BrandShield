import { Router } from "express";
import { z } from "zod";
import { get, run } from "../db";
import { nowIso } from "../lib/crypto";
import { badRequest } from "../lib/errors";
import { parse, clientIp } from "../middleware/http";
import { requireAuth, requirePermission, requireTenant } from "../middleware/auth";
import { recordAudit } from "../services/audit";
import {
  changePlan,
  getLimits,
  getPlan,
  getSubscription,
  listPlans,
  usageSnapshot,
} from "../services/usage";
import { notifyRoles } from "../services/notifications";

const router = Router();

router.get("/subscription", requireAuth, requireTenant, requirePermission("billing.view"), (req, res) => {
  const subscription = getSubscription(req.tenant!.id);
  const plan = getPlan(subscription.plan_id);
  const usage = usageSnapshot(req.tenant!.id);
  res.json({
    subscription,
    plan: {
      ...plan,
      limits: getLimits(req.tenant!.id),
      features: JSON.parse(plan.features_json) as string[],
    },
    usage,
    plans: listPlans(),
    sandbox: true,
    note:
      "Billing is in sandbox mode. No payment provider is integrated and no charge is made. Quotas are enforced server-side.",
  });
});

router.post("/change-plan", requireAuth, requireTenant, requirePermission("billing.manage"), (req, res, next) => {
  try {
    const body = parse(z.object({ planId: z.enum(["starter", "growth", "professional", "enterprise"]) }), req.body);
    const before = getSubscription(req.tenant!.id).plan_id;
    changePlan(req.tenant!.id, body.planId);
    recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "billing.plan.changed",
      entityType: "subscription",
      entityId: req.tenant!.id,
      metadata: { before, after: body.planId, sandbox: true },
      ip: clientIp(req),
    });
    res.json({
      ok: true,
      sandbox: true,
      message: "Plan changed in sandbox mode. No payment was taken.",
      subscription: getSubscription(req.tenant!.id),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/cancel", requireAuth, requireTenant, requirePermission("billing.manage"), (req, res, next) => {
  try {
    const body = parse(z.object({ reason: z.string().trim().min(4).max(1000) }), req.body);
    run(
      "UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE tenant_id = ?",
      nowIso(),
      req.tenant!.id,
    );
    run("UPDATE tenants SET status = 'cancelled', updated_at = ? WHERE id = ?", nowIso(), req.tenant!.id);
    recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "billing.subscription.cancelled",
      entityType: "subscription",
      entityId: req.tenant!.id,
      metadata: { reason: body.reason, sandbox: true },
      ip: clientIp(req),
    });
    notifyRoles(
      req.tenant!.id,
      {
        type: "billing.cancelled",
        title: "Subscription cancelled (sandbox)",
        body: "The workspace is now read-only. Data retention and deletion follow the documented policy and legal hold requirements.",
        link: "/settings/plan",
      },
      { roles: ["owner"] },
    );
    res.json({
      ok: true,
      message:
        "Subscription cancelled in sandbox mode. The workspace is read-only. No data has been deleted; retention and deletion require a separate confirmed workflow.",
    });
  } catch (error) {
    next(error);
  }
});

router.get("/usage", requireAuth, requireTenant, requirePermission("billing.view"), (req, res) => {
  res.json({
    usage: usageSnapshot(req.tenant!.id),
    limits: getLimits(req.tenant!.id),
    subscription: getSubscription(req.tenant!.id),
  });
});

export default router;
