"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.plansRouter = exports.invitationRouter = void 0;
const express_1 = require("express");
const zod_1 = require("zod");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const permissions_1 = require("../lib/permissions");
const config_1 = require("../config");
const http_1 = require("../middleware/http");
const auth_1 = require("../middleware/auth");
const notifications_1 = require("../services/notifications");
const audit_1 = require("../services/audit");
const usage_1 = require("../services/usage");
const usage_2 = require("../services/usage");
const webDiscovery_1 = require("../services/webDiscovery");
const company_1 = require("../services/company");
const searchConfig_1 = require("../services/searchConfig");
const router = (0, express_1.Router)();
const tenantSettingsSchema = zod_1.z
    .object({
    notifyHighPriority: zod_1.z.boolean().optional(),
    notifyWeeklyDigest: zod_1.z.boolean().optional(),
    matchThresholdHigh: zod_1.z.number().int().min(60).max(99).optional(),
    matchThresholdMedium: zod_1.z.number().int().min(40).max(95).optional(),
    senderName: zod_1.z.string().max(120).optional(),
    senderEmail: zod_1.z.string().email().max(254).optional(),
})
    .strict();
async function uniqueSlug(name) {
    const base = (0, crypto_1.slugify)(name) || "workspace";
    let candidate = base;
    let counter = 2;
    while (await (0, db_1.get)("SELECT id FROM tenants WHERE slug = ?", candidate)) {
        candidate = `${base}-${counter}`;
        counter += 1;
    }
    return candidate;
}
router.get("/", auth_1.requireAuth, async (req, res) => {
    res.json({
        memberships: await (0, db_1.all)(`SELECT t.id, t.name, t.slug, t.plan_id, t.status, t.trial_ends_at, m.role, m.created_at
       FROM memberships m JOIN tenants t ON t.id = m.tenant_id
       WHERE m.user_id = ? AND m.status = 'active' ORDER BY t.name`, req.user.id),
    });
});
router.post("/", auth_1.requireAuth, async (req, res, next) => {
    try {
        if (config_1.config.singleCompany && !await (0, company_1.canBootstrapCompany)()) {
            throw (0, errors_1.forbidden)("This installation runs a single company workspace. New organizations cannot be created.");
        }
        if (!req.user.emailVerifiedAt) {
            throw (0, errors_1.forbidden)("Verify your email address before creating an organization.");
        }
        const body = (0, http_1.parse)(zod_1.z.object({
            name: zod_1.z.string().trim().min(2).max(120),
            planId: zod_1.z.enum(["starter", "growth", "professional", "enterprise"]).default("starter"),
        }), req.body);
        const plan = await (0, usage_1.getPlan)(body.planId);
        const timestamp = (0, crypto_1.nowIso)();
        const tenantId = (0, crypto_1.newId)("ten");
        const trialEnds = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
        const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        await (0, db_1.tx)(async () => {
            await (0, db_1.run)(`INSERT INTO tenants (id, name, slug, plan_id, status, trial_ends_at, data_region, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'trialing', ?, 'eu-west', ?, ?, ?)`, tenantId, body.name, await uniqueSlug(body.name), plan.id, trialEnds, JSON.stringify({ notifyHighPriority: true, notifyWeeklyDigest: true }), timestamp, timestamp);
            await (0, db_1.run)("INSERT INTO memberships (id, tenant_id, user_id, role, status, created_at) VALUES (?, ?, ?, 'owner', 'active', ?)", (0, crypto_1.newId)("mem"), tenantId, req.user.id, timestamp);
            await (0, db_1.run)(`INSERT INTO subscriptions (id, tenant_id, plan_id, status, provider, current_period_start, current_period_end, created_at, updated_at)
         VALUES (?, ?, ?, 'trialing', 'sandbox', ?, ?, ?, ?)`, (0, crypto_1.newId)("sub"), tenantId, plan.id, timestamp, periodEnd, timestamp, timestamp);
            await (0, audit_1.recordAudit)({
                tenantId,
                actor: { id: req.user.id, email: req.user.email },
                action: "tenant.created",
                entityType: "tenant",
                entityId: tenantId,
                metadata: { name: body.name, planId: plan.id },
                ip: (0, http_1.clientIp)(req),
            });
        });
        res.status(201).json({
            tenant: await (0, db_1.get)("SELECT * FROM tenants WHERE id = ?", tenantId),
            role: "owner",
        });
    }
    catch (error) {
        next(error);
    }
});
router.get("/current", auth_1.requireAuth, auth_1.requireTenant, async (req, res) => {
    const tenant = req.tenant;
    const subscription = await (0, usage_1.getSubscription)(tenant.id);
    const limits = await (0, usage_1.getLimits)(tenant.id);
    const plan = await (0, usage_1.getPlan)(tenant.planId);
    const usage = await (0, usage_1.usageSnapshot)(tenant.id);
    res.json({
        tenant: {
            id: tenant.id,
            name: tenant.name,
            slug: tenant.slug,
            plan_id: tenant.planId,
            plan_name: tenant.planName,
            status: tenant.status,
            role: tenant.role,
            trial_ends_at: tenant.trialEndsAt,
            settings: tenant.settings,
        },
        plan: {
            ...plan,
            limits,
            features: JSON.parse(plan.features_json),
            limits_json: undefined,
            features_json: undefined,
        },
        subscription,
        usage: {
            ...usage,
            seatsIncludingPending: usage.seats + usage.pendingInvites,
            storageMb: Math.round((usage.storageBytes / (1024 * 1024)) * 10) / 10,
            scanCreditsLimit: limits.scanCreditsPerMonth,
            brandsLimit: limits.brands,
            assetsLimit: limits.assets,
            seatsLimit: limits.seats,
        },
        role: tenant.role,
        roleLabel: permissions_1.ROLE_LABELS[tenant.role],
        permissions: (0, permissions_1.permissionsFor)(tenant.role),
        platformAdmin: req.user.isPlatformAdmin,
        demoMode: config_1.config.isDemo,
        singleCompany: config_1.config.singleCompany,
    });
});
router.patch("/current", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("org.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({
            name: zod_1.z.string().trim().min(2).max(120).optional(),
            settings: tenantSettingsSchema.optional(),
        }), req.body);
        const tenant = req.tenant;
        const currentSettings = tenant.settings ?? {};
        const nextSettings = body.settings ? { ...currentSettings, ...body.settings } : currentSettings;
        if (nextSettings.matchThresholdHigh !== undefined &&
            nextSettings.matchThresholdMedium !== undefined &&
            nextSettings.matchThresholdMedium >= nextSettings.matchThresholdHigh) {
            throw (0, errors_1.badRequest)("The medium-priority threshold must be lower than the high-priority threshold.");
        }
        await (0, db_1.run)("UPDATE tenants SET name = COALESCE(?, name), settings_json = ?, updated_at = ? WHERE id = ?", body.name ?? null, JSON.stringify(nextSettings), (0, crypto_1.nowIso)(), tenant.id);
        await (0, audit_1.recordAudit)({
            tenantId: tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "tenant.settings.updated",
            entityType: "tenant",
            entityId: tenant.id,
            metadata: { changed: Object.keys(body) },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.get("/audit", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("audit.view"), async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100)));
    const offset = Math.max(0, Number(req.query.offset ?? 0));
    const logs = (await (0, db_1.all)(`SELECT id, actor_id, actor_email, action, entity_type, entity_id, metadata_json, ip, created_at
     FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`, req.tenant.id, limit, offset)).map((row) => ({ ...row, metadata: JSON.parse(row.metadata_json) }));
    const total = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM audit_logs WHERE tenant_id = ?", req.tenant.id))?.count ?? 0;
    res.json({ logs, total, limit, offset });
});
/* ---------------------------- search integration --------------------------- */
async function searchIntegrationResponse(tenantId) {
    const resolved = await (0, searchConfig_1.resolveSearchConfig)(tenantId);
    const platform = (0, webDiscovery_1.liveDiscoveryStatus)();
    return {
        provider: resolved.provider,
        source: resolved.source,
        available: resolved.available,
        keyConfigured: resolved.keyConfigured,
        keyError: resolved.keyError,
        engineId: resolved.engineId,
        updatedAt: resolved.updatedAt,
        label: resolved.label,
        message: resolved.message,
        platform: {
            available: platform.searchAvailable,
            provider: platform.searchProvider,
            label: platform.searchProviderLabel,
            source: platform.searchSource,
        },
        providers: [
            { key: "serpapi", label: "SerpAPI (Google Lens) — last fallback after Serper.dev and SearchAPI.io" },
            { key: "bing", label: "Bing Web Search API" },
            { key: "google_cse", label: "Google Programmable Search" },
        ],
    };
}
router.get("/current/search-integration", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("org.manage"), async (req, res) => {
    res.json({ integration: await searchIntegrationResponse(req.tenant.id) });
});
router.put("/current/search-integration", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("org.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({
            provider: zod_1.z.enum(["none", "serpapi", "bing", "google_cse"]),
            apiKey: zod_1.z.string().trim().max(500).optional(),
            engineId: zod_1.z.string().trim().max(200).optional(),
        }), req.body);
        const updated = await (0, searchConfig_1.saveSearchIntegration)(req.tenant.id, req.user.id, body);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "search.integration.updated",
            entityType: "search_integration",
            entityId: req.tenant.id,
            metadata: { provider: body.provider, apiKeyProvided: Boolean(body.apiKey), engineIdProvided: Boolean(body.engineId) },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ integration: await searchIntegrationResponse(req.tenant.id), available: updated.available });
    }
    catch (error) {
        next(error);
    }
});
router.delete("/current/search-integration", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("org.manage"), async (req, res, next) => {
    try {
        await (0, searchConfig_1.clearSearchIntegration)(req.tenant.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "search.integration.removed",
            entityType: "search_integration",
            entityId: req.tenant.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ integration: await searchIntegrationResponse(req.tenant.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/current/search-integration/test", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("org.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ query: zod_1.z.string().trim().min(2).max(200).optional() }), req.body ?? {});
        const resolved = await (0, searchConfig_1.resolveSearchConfig)(req.tenant.id);
        if (!resolved.runtime) {
            throw (0, errors_1.badRequest)(resolved.message || "Search API is not configured.");
        }
        const query = body.query || `"${req.tenant.name}" product`;
        const result = await (0, webDiscovery_1.testSearchProvider)(resolved.runtime, query);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "search.integration.tested",
            entityType: "search_integration",
            entityId: req.tenant.id,
            metadata: { provider: resolved.provider, resultCount: result.resultCount },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true, ...result });
    }
    catch (error) {
        next(error);
    }
});
/* ---------------------------------- members -------------------------------- */
router.get("/members", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("members.view"), async (req, res) => {
    const members = await (0, db_1.all)(`SELECT m.id, m.user_id, m.role, m.status, m.created_at, u.email, u.display_name, u.email_verified_at,
            u.mfa_enabled, u.status AS user_status
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = ? ORDER BY CASE m.role
       WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 WHEN 'legal_approver' THEN 3 WHEN 'reviewer' THEN 4 ELSE 5 END, u.display_name`, req.tenant.id);
    const invitations = await (0, db_1.all)(`SELECT id, email, role, expires_at, accepted_at, created_at
     FROM invitations WHERE tenant_id = ? AND accepted_at IS NULL ORDER BY created_at DESC`, req.tenant.id);
    res.json({ members, invitations, canManage: (0, permissions_1.can)(req.tenant.role, "members.manage") });
});
const inviteSchema = zod_1.z.object({
    email: zod_1.z.string().trim().toLowerCase().email().max(254),
    role: zod_1.z.enum(permissions_1.ASSIGNABLE_ROLES),
});
async function createInvitation(tenantId, email, role, invitedBy) {
    await (0, usage_1.assertCanAddSeat)(tenantId);
    if (role === "legal_approver")
        await (0, usage_1.assertCanAddApprover)(tenantId);
    if (role === "owner" && !config_1.config.singleCompany) {
        throw (0, errors_1.badRequest)("Invite owners through the ownership transfer process, not a standard invitation.");
    }
    const existingMember = await (0, db_1.get)(`SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND lower(u.email) = lower(?)`, tenantId, email);
    if (existingMember)
        throw (0, errors_1.conflict)("That person is already a member of this organization.");
    await (0, db_1.run)("UPDATE invitations SET accepted_at = ? WHERE tenant_id = ? AND lower(email) = lower(?) AND accepted_at IS NULL", (0, crypto_1.nowIso)(), tenantId, email);
    const token = (0, crypto_1.randomToken)(24);
    const invitationId = (0, crypto_1.newId)("inv");
    await (0, db_1.run)(`INSERT INTO invitations (id, tenant_id, email, role, token_hash, invited_by, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, invitationId, tenantId, email, role, (0, crypto_1.sha256)(token), invitedBy, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(), (0, crypto_1.nowIso)());
    return { token, id: invitationId };
}
function invitationEmail(tenantName, inviter, role, token) {
    const url = `${config_1.config.appOrigin}/invite?token=${encodeURIComponent(token)}`;
    return {
        url,
        subject: `${inviter} invited you to ${tenantName} on BrandShield`,
        body: `${inviter} invited you to join ${tenantName} as ${permissions_1.ROLE_LABELS[role]}.\n\nAccept the invitation:\n${url}\n\nThis invitation expires in 7 days. If you were not expecting it, you can ignore this email.`,
    };
}
router.post("/invitations", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("members.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(inviteSchema, req.body);
        const storedRole = (0, permissions_1.toStoredRole)(body.role);
        const { token, id } = await createInvitation(req.tenant.id, body.email, storedRole, req.user.id);
        const mail = invitationEmail(req.tenant.name, req.user.displayName, storedRole, token);
        await (0, notifications_1.enqueueEmail)({
            tenantId: req.tenant.id,
            to: body.email,
            subject: mail.subject,
            body: mail.body,
            template: "member_invitation",
        });
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "member.invited",
            entityType: "invitation",
            entityId: id,
            metadata: { email: body.email, role: storedRole },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ id, ...(config_1.config.isDemo ? { devInviteUrl: mail.url } : {}) });
    }
    catch (error) {
        next(error);
    }
});
router.delete("/invitations/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("members.manage"), async (req, res, next) => {
    try {
        const invite = await (0, db_1.get)("SELECT id, email FROM invitations WHERE id = ? AND tenant_id = ? AND accepted_at IS NULL", req.params.id, req.tenant.id);
        if (!invite)
            throw (0, errors_1.notFound)("Invitation not found.");
        await (0, db_1.run)("UPDATE invitations SET accepted_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), invite.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "invitation.revoked",
            entityType: "invitation",
            entityId: invite.id,
            metadata: { email: invite.email },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/members/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("members.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({
            role: zod_1.z.enum(permissions_1.ASSIGNABLE_ROLES).optional(),
            status: zod_1.z.enum(["active", "suspended"]).optional(),
        }), req.body);
        const newRole = body.role ? (0, permissions_1.toStoredRole)(body.role) : undefined;
        const membership = await (0, db_1.get)(`SELECT m.id, m.user_id, m.role, m.status, u.email FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.id = ? AND m.tenant_id = ?`, req.params.id, req.tenant.id);
        if (!membership)
            throw (0, errors_1.notFound)("Member not found.");
        if (membership.user_id === req.user.id && newRole && newRole !== "owner" && membership.role === "owner") {
            throw (0, errors_1.badRequest)(config_1.config.singleCompany
                ? "You cannot remove your own Admin access. Ask another Admin to change your role."
                : "Transfer ownership to another member before changing your own owner role.");
        }
        if (membership.role === "owner" && ((newRole !== undefined && newRole !== "owner") || body.status === "suspended")) {
            const owners = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM memberships WHERE tenant_id = ? AND role = 'owner' AND status = 'active'", req.tenant.id))?.count ?? 0;
            if (owners <= 1)
                throw (0, errors_1.badRequest)("An organization must keep at least one active owner.");
        }
        if (newRole === "legal_approver" && membership.role !== "legal_approver") {
            await (0, usage_1.assertCanAddApprover)(req.tenant.id);
        }
        await (0, db_1.run)("UPDATE memberships SET role = COALESCE(?, role), status = COALESCE(?, status) WHERE id = ?", newRole ?? null, body.status ?? null, membership.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "member.updated",
            entityType: "membership",
            entityId: membership.id,
            metadata: { email: membership.email, before: { role: membership.role, status: membership.status }, after: { ...body, role: newRole ?? undefined } },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.delete("/members/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("members.manage"), async (req, res, next) => {
    try {
        const membership = await (0, db_1.get)(`SELECT m.id, m.user_id, m.role, u.email FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.id = ? AND m.tenant_id = ?`, req.params.id, req.tenant.id);
        if (!membership)
            throw (0, errors_1.notFound)("Member not found.");
        if (membership.role === "owner") {
            const owners = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM memberships WHERE tenant_id = ? AND role = 'owner' AND status = 'active'", req.tenant.id))?.count ?? 0;
            if (owners <= 1)
                throw (0, errors_1.badRequest)("An organization must keep at least one active owner.");
        }
        if (config_1.config.singleCompany && membership.user_id === req.user.id)
            throw (0, errors_1.badRequest)("You cannot remove yourself.");
        await (0, db_1.run)("DELETE FROM memberships WHERE id = ?", membership.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "member.removed",
            entityType: "membership",
            entityId: membership.id,
            metadata: { email: membership.email, role: membership.role },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
/* ------------------------------- invitations ------------------------------- */
exports.invitationRouter = (0, express_1.Router)();
exports.invitationRouter.get("/:token", async (req, res) => {
    const row = await (0, db_1.get)(`SELECT i.id, i.email, i.role, i.expires_at, i.accepted_at, t.name AS tenant_name
     FROM invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ?`, (0, crypto_1.sha256)(req.params.token));
    if (!row || row.accepted_at || new Date(row.expires_at) < new Date()) {
        res.status(404).json({ error: { code: "not_found", message: "This invitation is invalid or has expired." } });
        return;
    }
    const [local, domain] = row.email.split("@");
    res.json({
        invitation: {
            email: row.email,
            maskedEmail: `${local.slice(0, 2)}${"•".repeat(Math.max(2, local.length - 2))}@${domain}`,
            role: row.role,
            roleLabel: permissions_1.ROLE_LABELS[row.role],
            tenantName: row.tenant_name,
            expiresAt: row.expires_at,
        },
    });
});
exports.invitationRouter.post("/:token/accept", auth_1.requireAuth, async (req, res, next) => {
    try {
        if (!req.user.emailVerifiedAt)
            throw (0, errors_1.forbidden)("Verify your email address before accepting an invitation.");
        const row = await (0, db_1.get)(`SELECT i.id, i.tenant_id, i.email, i.role, i.expires_at, i.accepted_at, t.name AS tenant_name
       FROM invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ?`, (0, crypto_1.sha256)(req.params.token));
        if (!row || row.accepted_at || new Date(row.expires_at) < new Date()) {
            throw (0, errors_1.notFound)("This invitation is invalid or has expired.");
        }
        if (row.email.toLowerCase() !== req.user.email.toLowerCase()) {
            throw (0, errors_1.forbidden)("This invitation was issued to a different email address.");
        }
        await (0, db_1.tx)(async () => {
            const existing = await (0, db_1.get)("SELECT id FROM memberships WHERE tenant_id = ? AND user_id = ?", row.tenant_id, req.user.id);
            if (existing) {
                await (0, db_1.run)("UPDATE memberships SET role = ?, status = 'active' WHERE id = ?", row.role, existing.id);
            }
            else {
                await (0, usage_1.assertCanAddSeat)(row.tenant_id);
                if (row.role === "legal_approver")
                    await (0, usage_1.assertCanAddApprover)(row.tenant_id);
                await (0, db_1.run)("INSERT INTO memberships (id, tenant_id, user_id, role, status, invited_by, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?)", (0, crypto_1.newId)("mem"), row.tenant_id, req.user.id, row.role, null, (0, crypto_1.nowIso)());
            }
            await (0, db_1.run)("UPDATE invitations SET accepted_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), row.id);
            await (0, audit_1.recordAudit)({
                tenantId: row.tenant_id,
                actor: { id: req.user.id, email: req.user.email },
                action: "invitation.accepted",
                entityType: "invitation",
                entityId: row.id,
                metadata: { role: row.role },
                ip: (0, http_1.clientIp)(req),
            });
        });
        await (0, notifications_1.notifyRoles)(row.tenant_id, {
            type: "member.joined",
            title: `${req.user.displayName} joined ${row.tenant_name}`,
            body: `They accepted an invitation as ${permissions_1.ROLE_LABELS[row.role]}.`,
            link: "/settings/members",
        }, { roles: ["owner", "manager"] });
        res.json({ ok: true, tenantId: row.tenant_id, role: row.role });
    }
    catch (error) {
        next(error);
    }
});
exports.plansRouter = (0, express_1.Router)();
exports.plansRouter.get("/", async (_req, res) => {
    res.json({ plans: await (0, usage_2.listPlans)() });
});
exports.default = router;
//# sourceMappingURL=tenants.js.map