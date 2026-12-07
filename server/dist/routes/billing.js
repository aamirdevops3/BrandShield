"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const http_1 = require("../middleware/http");
const auth_1 = require("../middleware/auth");
const audit_1 = require("../services/audit");
const usage_1 = require("../services/usage");
const notifications_1 = require("../services/notifications");
const router = (0, express_1.Router)();
router.get("/subscription", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("billing.view"), async (req, res) => {
    const subscription = await (0, usage_1.getSubscription)(req.tenant.id);
    const plan = await (0, usage_1.getPlan)(subscription.plan_id);
    const usage = await (0, usage_1.usageSnapshot)(req.tenant.id);
    res.json({
        subscription,
        plan: {
            ...plan,
            limits: await (0, usage_1.getLimits)(req.tenant.id),
            features: JSON.parse(plan.features_json),
        },
        usage,
        plans: await (0, usage_1.listPlans)(),
        sandbox: true,
        note: "Billing is in sandbox mode. No payment provider is integrated and no charge is made. Quotas are enforced server-side.",
    });
});
router.post("/change-plan", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("billing.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ planId: zod_1.z.enum(["starter", "growth", "professional", "enterprise"]) }), req.body);
        const before = (await (0, usage_1.getSubscription)(req.tenant.id)).plan_id;
        await (0, usage_1.changePlan)(req.tenant.id, body.planId);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "billing.plan.changed",
            entityType: "subscription",
            entityId: req.tenant.id,
            metadata: { before, after: body.planId, sandbox: true },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({
            ok: true,
            sandbox: true,
            message: "Plan changed in sandbox mode. No payment was taken.",
            subscription: await (0, usage_1.getSubscription)(req.tenant.id),
        });
    }
    catch (error) {
        next(error);
    }
});
router.post("/cancel", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("billing.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ reason: zod_1.z.string().trim().min(4).max(1000) }), req.body);
        await (0, db_1.run)("UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE tenant_id = ?", (0, crypto_1.nowIso)(), req.tenant.id);
        await (0, db_1.run)("UPDATE tenants SET status = 'cancelled', updated_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), req.tenant.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "billing.subscription.cancelled",
            entityType: "subscription",
            entityId: req.tenant.id,
            metadata: { reason: body.reason, sandbox: true },
            ip: (0, http_1.clientIp)(req),
        });
        await (0, notifications_1.notifyRoles)(req.tenant.id, {
            type: "billing.cancelled",
            title: "Subscription cancelled (sandbox)",
            body: "The workspace is now read-only. Data retention and deletion follow the documented policy and legal hold requirements.",
            link: "/settings/plan",
        }, { roles: ["owner"] });
        res.json({
            ok: true,
            message: "Subscription cancelled in sandbox mode. The workspace is read-only. No data has been deleted; retention and deletion require a separate confirmed workflow.",
        });
    }
    catch (error) {
        next(error);
    }
});
router.get("/usage", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("billing.view"), async (req, res) => {
    res.json({
        usage: await (0, usage_1.usageSnapshot)(req.tenant.id),
        limits: await (0, usage_1.getLimits)(req.tenant.id),
        subscription: await (0, usage_1.getSubscription)(req.tenant.id),
    });
});
exports.default = router;
//# sourceMappingURL=billing.js.map