"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.primaryTenantId = primaryTenantId;
exports.canBootstrapCompany = canBootstrapCompany;
exports.saasOnly = saasOnly;
exports.normalizeRolesForSingleCompany = normalizeRolesForSingleCompany;
exports.createCompanyWithAdmin = createCompanyWithAdmin;
exports.bootstrapDefaultCompany = bootstrapDefaultCompany;
const db_1 = require("../db");
const config_1 = require("../config");
const crypto_1 = require("../lib/crypto");
const passwords_1 = require("../lib/passwords");
const errors_1 = require("../lib/errors");
/**
 * Single-company mode helpers. The database stays multi-tenant; in this mode the
 * application simply works with one "primary" tenant (the oldest) and exposes two
 * roles: admin (stored as `owner`) and user (stored as `reviewer`).
 */
async function primaryTenantId() {
    return (await (0, db_1.get)("SELECT id FROM tenants ORDER BY created_at ASC, id ASC LIMIT 1"))?.id ?? null;
}
/** True when no company exists yet, so the first registered user may create it. */
async function canBootstrapCompany() {
    return config_1.config.singleCompany && await primaryTenantId() === null;
}
/** Express guard that makes a SaaS-only route disappear in single-company mode. */
function saasOnly(_req, _res, next) {
    if (config_1.config.singleCompany)
        return next((0, errors_1.notFound)("Not found."));
    next();
}
/**
 * Collapse legacy roles to the two single-company roles:
 *   owner / manager / legal_approver -> owner (Admin)
 *   reviewer / viewer               -> reviewer (User)
 * Idempotent; runs at startup in single-company mode only.
 */
async function normalizeRolesForSingleCompany() {
    if (!config_1.config.singleCompany)
        return;
    await (0, db_1.tx)(async () => {
        await (0, db_1.run)("UPDATE memberships SET role = 'owner' WHERE role IN ('manager','legal_approver')");
        await (0, db_1.run)("UPDATE memberships SET role = 'reviewer' WHERE role = 'viewer'");
        await (0, db_1.run)("UPDATE invitations SET role = 'owner' WHERE role IN ('manager','legal_approver') AND accepted_at IS NULL");
        await (0, db_1.run)("UPDATE invitations SET role = 'reviewer' WHERE role = 'viewer' AND accepted_at IS NULL");
    });
}
/** Create the company workspace and make `userId` its first Admin. */
async function createCompanyWithAdmin(userId) {
    const tenantId = (0, crypto_1.newId)("ten");
    const timestamp = (0, crypto_1.nowIso)();
    const periodEnd = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    await (0, db_1.tx)(async () => {
        await (0, db_1.run)(`INSERT INTO tenants (id, name, slug, plan_id, status, trial_ends_at, data_region, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, 'enterprise', 'active', NULL, 'eu-west', ?, ?, ?)`, tenantId, config_1.config.companyName, (0, crypto_1.slugify)(config_1.config.companyName) || "company", JSON.stringify({ notifyHighPriority: true, notifyWeeklyDigest: true }), timestamp, timestamp);
        await (0, db_1.run)("INSERT INTO memberships (id, tenant_id, user_id, role, status, created_at) VALUES (?, ?, ?, 'owner', 'active', ?)", (0, crypto_1.newId)("mem"), tenantId, userId, timestamp);
        await (0, db_1.run)(`INSERT INTO subscriptions (id, tenant_id, plan_id, status, provider, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, 'enterprise', 'active', 'sandbox', ?, ?, ?, ?)`, (0, crypto_1.newId)("sub"), tenantId, timestamp, periodEnd, timestamp, timestamp);
    });
    return tenantId;
}
/**
 * First start of an empty single-company install: create the company, its default
 * brand and the default administrator (username/password from config, "Admin"/"Admin").
 * Does nothing when a company already exists.
 */
async function bootstrapDefaultCompany() {
    if (!await canBootstrapCompany())
        return false;
    const timestamp = (0, crypto_1.nowIso)();
    const userId = (0, crypto_1.newId)("usr");
    const username = config_1.config.adminUsername.toLowerCase();
    await (0, db_1.run)(`INSERT INTO users (id, email, password_hash, display_name, status, email_verified_at, is_platform_admin,
       mfa_enabled, notification_prefs_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, 0, 0, '{"emailNotifications":true}', ?, ?)`, userId, username, (0, passwords_1.hashPassword)(config_1.config.adminPassword), config_1.config.adminUsername, timestamp, timestamp, timestamp);
    const tenantId = await createCompanyWithAdmin(userId);
    const brandName = config_1.config.companyName;
    await (0, db_1.run)(`INSERT INTO brands (id, tenant_id, brand_name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, (0, crypto_1.newId)("brd"), tenantId, brandName, (0, crypto_1.slugify)(brandName) || "brand", timestamp, timestamp);
    return true;
}
//# sourceMappingURL=company.js.map