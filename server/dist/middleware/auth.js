"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireAuth = requireAuth;
exports.requireTenant = requireTenant;
exports.requirePermission = requirePermission;
exports.requireAnyPermission = requireAnyPermission;
exports.requirePlatformAdmin = requirePlatformAdmin;
exports.tenantId = tenantId;
const db_1 = require("../db");
const config_1 = require("../config");
const company_1 = require("../services/company");
const permissions_1 = require("../lib/permissions");
const errors_1 = require("../lib/errors");
const auth_1 = require("../services/auth");
async function requireAuth(req, _res, next) {
    const session = await (0, auth_1.resolveSession)(req.cookies?.[config_1.COOKIE_NAME]);
    if (!session)
        return next((0, errors_1.unauthorized)("Sign in required."));
    req.user = {
        id: session.id,
        email: session.email,
        displayName: session.display_name,
        isPlatformAdmin: Number(session.is_platform_admin) === 1,
        emailVerifiedAt: session.email_verified_at,
        mfaEnabled: Number(session.mfa_enabled) === 1,
        status: session.status,
    };
    next();
}
async function requireTenant(req, _res, next) {
    if (!req.user)
        return next((0, errors_1.unauthorized)());
    // Single-company mode always works against the one company workspace.
    const tenantId = config_1.config.singleCompany ? await (0, company_1.primaryTenantId)() : req.header(config_1.TENANT_HEADER);
    if (!tenantId) {
        return next((0, errors_1.unauthorized)("Select an organization (missing X-Tenant-Id header)."));
    }
    const membership = await (0, db_1.get)(`SELECT m.role, t.id AS tenant_id, t.name, t.slug, t.plan_id, p.name AS plan_name, t.status,
            t.trial_ends_at, t.settings_json
     FROM memberships m
     JOIN tenants t ON t.id = m.tenant_id
     JOIN plans p ON p.id = t.plan_id
     WHERE m.tenant_id = ? AND m.user_id = ? AND m.status = 'active'`, tenantId, req.user.id);
    if (!membership)
        return next((0, errors_1.forbidden)("You are not an active member of this organization."));
    if (membership.status === "suspended") {
        return next((0, errors_1.forbidden)("This organization is suspended. Contact support."));
    }
    if (["cancelled", "past_due"].includes(membership.status) && !["GET", "HEAD"].includes(req.method)) {
        return next((0, errors_1.forbidden)("This organization's subscription is not active. Read-only access is available until billing is resolved."));
    }
    let settings = {};
    try {
        settings = JSON.parse(membership.settings_json);
    }
    catch {
        settings = {};
    }
    req.tenant = {
        id: membership.tenant_id,
        name: membership.name,
        slug: membership.slug,
        planId: membership.plan_id,
        planName: membership.plan_name,
        status: membership.status,
        role: membership.role,
        settings,
        trialEndsAt: membership.trial_ends_at,
    };
    next();
}
function requirePermission(action) {
    return (req, _res, next) => {
        if (!req.tenant)
            return next((0, errors_1.unauthorized)());
        if (!(0, permissions_1.can)(req.tenant.role, action)) {
            return next((0, errors_1.forbidden)(`Your role (${req.tenant.role.replace(/_/g, " ")}) cannot perform this action.`));
        }
        next();
    };
}
function requireAnyPermission(actions) {
    return (req, _res, next) => {
        if (!req.tenant)
            return next((0, errors_1.unauthorized)());
        if (!actions.some((action) => (0, permissions_1.can)(req.tenant.role, action))) {
            return next((0, errors_1.forbidden)("Your role cannot perform this action."));
        }
        next();
    };
}
function requirePlatformAdmin(req, _res, next) {
    if (!req.user)
        return next((0, errors_1.unauthorized)());
    if (!req.user.isPlatformAdmin)
        return next((0, errors_1.forbidden)("Platform administrator access required."));
    next();
}
function tenantId(req) {
    if (!req.tenant)
        throw (0, errors_1.unauthorized)();
    return req.tenant.id;
}
//# sourceMappingURL=auth.js.map