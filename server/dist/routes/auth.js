"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const db_1 = require("../db");
const config_1 = require("../config");
const config_2 = require("../config");
const crypto_1 = require("../lib/crypto");
const passwords_1 = require("../lib/passwords");
const errors_1 = require("../lib/errors");
const company_1 = require("../services/company");
const http_1 = require("../middleware/http");
const auth_1 = require("../middleware/auth");
const auth_2 = require("../services/auth");
const notifications_1 = require("../services/notifications");
const audit_1 = require("../services/audit");
const router = (0, express_1.Router)();
const emailSchema = zod_1.z.string().trim().toLowerCase().email().max(254);
const passwordSchema = zod_1.z.string().min(12).max(200);
const registerSchema = zod_1.z.object({
    email: emailSchema,
    password: passwordSchema,
    displayName: zod_1.z.string().trim().min(2).max(120),
    inviteToken: zod_1.z.string().min(10).optional(),
});
async function sendVerificationEmail(user) {
    const token = await (0, auth_2.createEmailToken)(user.id, "verify_email");
    const url = `${config_2.config.appOrigin}/verify-email?token=${encodeURIComponent(token)}`;
    await (0, notifications_1.enqueueEmail)({
        to: user.email,
        subject: "Verify your BrandShield email",
        body: `Hello ${user.display_name},\n\nVerify your email address to create your organization:\n${url}\n\nThis link expires in 24 hours. If you did not create an account, ignore this email.`,
        template: "verify_email",
    });
    return url;
}
router.post("/register", async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(registerSchema, req.body);
        // Single-company mode: sign-up is by invitation only, except for the very
        // first account, which creates the company and becomes its Admin.
        const bootstrap = await (0, company_1.canBootstrapCompany)();
        if (config_2.config.singleCompany && !bootstrap && !body.inviteToken) {
            throw (0, errors_1.forbidden)("Registration is by invitation only. Ask an administrator to invite you.");
        }
        const problems = (0, passwords_1.passwordProblems)(body.password);
        if (problems.length > 0) {
            throw new errors_1.AppError(422, "validation_failed", "Choose a stronger password.", problems.map((p) => ({ path: "password", message: p })));
        }
        if (await (0, auth_2.findUserByEmail)(body.email)) {
            throw (0, errors_1.conflict)("An account with that email already exists. Try signing in.");
        }
        const user = await (0, auth_2.createUser)({
            email: body.email,
            passwordHash: (0, passwords_1.hashPassword)(body.password),
            displayName: body.displayName,
        });
        const verifyUrl = await sendVerificationEmail(user);
        if (bootstrap)
            await (0, company_1.createCompanyWithAdmin)(user.id);
        let acceptedInvite = false;
        if (body.inviteToken) {
            const invitation = await (0, db_1.get)("SELECT id, tenant_id, email, role, expires_at, accepted_at FROM invitations WHERE token_hash = ?", (0, crypto_1.sha256)(body.inviteToken));
            if (invitation &&
                !invitation.accepted_at &&
                new Date(invitation.expires_at) > new Date() &&
                invitation.email.toLowerCase() === body.email) {
                await (0, db_1.run)("INSERT INTO memberships (id, tenant_id, user_id, role, status, created_at) VALUES (?, ?, ?, ?, 'active', ?) ON CONFLICT DO NOTHING", (0, crypto_1.newId)("mem"), invitation.tenant_id, user.id, invitation.role, (0, crypto_1.nowIso)());
                await (0, db_1.run)("UPDATE invitations SET accepted_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), invitation.id);
                acceptedInvite = true;
            }
        }
        const session = await (0, auth_2.createSession)(user.id, { userAgent: req.header("user-agent"), ip: (0, http_1.clientIp)(req) ?? undefined });
        res.cookie(config_1.COOKIE_NAME, session.token, (0, auth_2.sessionCookieOptions)());
        await (0, audit_1.recordAudit)({
            actor: { id: user.id, email: user.email },
            action: "auth.register",
            entityType: "user",
            entityId: user.id,
            metadata: { acceptedInvite },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({
            user: (0, auth_2.publicUser)(user),
            memberships: await (0, auth_2.listMembershipsForUser)(user.id),
            verified: false,
            ...(config_2.config.isDemo ? { devVerifyUrl: verifyUrl } : {}),
            acceptedInvite,
        });
    }
    catch (error) {
        next(error);
    }
});
// Accepts an email address or a plain username (e.g. the default "Admin" account).
const loginSchema = zod_1.z.object({
    email: zod_1.z.string().trim().toLowerCase().min(1).max(254),
    password: zod_1.z.string().min(1).max(200),
});
router.post("/login", async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(loginSchema, req.body);
        const user = await (0, auth_2.findUserByEmail)(body.email);
        if (!user || !(0, passwords_1.verifyPassword)(body.password, user.password_hash)) {
            await (0, audit_1.recordAudit)({
                action: "auth.login.failed",
                entityType: "user",
                metadata: { email: body.email },
                ip: (0, http_1.clientIp)(req),
            });
            throw (0, errors_1.unauthorized)("Username/email or password is incorrect.");
        }
        if (user.status !== "active") {
            throw new errors_1.AppError(403, "forbidden", "This account is suspended. Contact your administrator.");
        }
        if (Number(user.mfa_enabled) === 1) {
            const challenge = (0, auth_2.issueMfaChallenge)(user.id);
            res.json({ mfaRequired: true, challenge });
            return;
        }
        const session = await (0, auth_2.createSession)(user.id, { userAgent: req.header("user-agent"), ip: (0, http_1.clientIp)(req) ?? undefined });
        res.cookie(config_1.COOKIE_NAME, session.token, (0, auth_2.sessionCookieOptions)());
        await (0, audit_1.recordAudit)({
            actor: { id: user.id, email: user.email },
            action: "auth.login",
            entityType: "user",
            entityId: user.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ user: (0, auth_2.publicUser)(user), memberships: await (0, auth_2.listMembershipsForUser)(user.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/mfa", async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ challenge: zod_1.z.string().min(10), code: zod_1.z.string().min(6).max(8) }), req.body);
        const userId = (0, auth_2.verifyMfaChallenge)(body.challenge);
        const user = await (0, auth_2.findUserById)(userId);
        if (!user || !user.mfa_secret || Number(user.mfa_enabled) !== 1) {
            throw (0, errors_1.unauthorized)("Multi-factor authentication is not configured. Sign in again.");
        }
        if (!(0, passwords_1.verifyTotp)(user.mfa_secret, body.code)) {
            throw (0, errors_1.unauthorized)("That verification code is not valid. Check the time on your authenticator and try again.");
        }
        const session = await (0, auth_2.createSession)(user.id, { userAgent: req.header("user-agent"), ip: (0, http_1.clientIp)(req) ?? undefined });
        res.cookie(config_1.COOKIE_NAME, session.token, (0, auth_2.sessionCookieOptions)());
        await (0, audit_1.recordAudit)({
            actor: { id: user.id, email: user.email },
            action: "auth.login.mfa",
            entityType: "user",
            entityId: user.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ user: (0, auth_2.publicUser)(user), memberships: await (0, auth_2.listMembershipsForUser)(user.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/logout", async (req, res) => {
    await (0, auth_2.destroySession)(req.cookies?.[config_1.COOKIE_NAME]);
    res.clearCookie(config_1.COOKIE_NAME, { path: "/" });
    res.json({ ok: true });
});
router.get("/me", auth_1.requireAuth, async (req, res) => {
    res.json({ user: req.user, memberships: await (0, auth_2.listMembershipsForUser)(req.user.id) });
});
const tokenSchema = zod_1.z.object({ token: zod_1.z.string().min(10) });
router.post("/verify-email", async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(tokenSchema, req.body);
        const { userId } = await (0, auth_2.consumeEmailToken)(body.token, "verify_email");
        await (0, db_1.run)("UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), (0, crypto_1.nowIso)(), userId);
        await (0, audit_1.recordAudit)({
            actor: req.user ? { id: req.user.id, email: req.user.email } : null,
            action: "auth.email.verified",
            entityType: "user",
            entityId: userId,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.post("/resend-verification", auth_1.requireAuth, async (req, res, next) => {
    try {
        if (req.user.emailVerifiedAt)
            throw (0, errors_1.badRequest)("Your email is already verified.");
        const user = await (0, auth_2.findUserById)(req.user.id);
        if (!user)
            throw (0, errors_1.unauthorized)();
        const url = await sendVerificationEmail(user);
        res.json({ ok: true, ...(config_2.config.isDemo ? { devVerifyUrl: url } : {}) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/forgot-password", async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ email: emailSchema }), req.body);
        const user = await (0, auth_2.findUserByEmail)(body.email);
        let devResetUrl;
        if (user) {
            const token = await (0, auth_2.createEmailToken)(user.id, "reset_password");
            const url = `${config_2.config.appOrigin}/reset-password?token=${encodeURIComponent(token)}`;
            await (0, notifications_1.enqueueEmail)({
                to: user.email,
                subject: "Reset your BrandShield password",
                body: `Hello ${user.display_name},\n\nUse this link to choose a new password:\n${url}\n\nThis link expires in 60 minutes. If you did not request a reset, you can ignore this email.`,
                template: "reset_password",
            });
            if (config_2.config.isDemo)
                devResetUrl = url;
        }
        res.json({
            ok: true,
            message: "If an account exists for that email, a reset link has been sent.",
            ...(devResetUrl ? { devResetUrl } : {}),
        });
    }
    catch (error) {
        next(error);
    }
});
router.post("/reset-password", async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ token: zod_1.z.string().min(10), password: passwordSchema }), req.body);
        const problems = (0, passwords_1.passwordProblems)(body.password);
        if (problems.length > 0) {
            throw new errors_1.AppError(422, "validation_failed", "Choose a stronger password.", problems.map((p) => ({ path: "password", message: p })));
        }
        const { userId } = await (0, auth_2.consumeEmailToken)(body.token, "reset_password");
        await (0, db_1.run)("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", (0, passwords_1.hashPassword)(body.password), (0, crypto_1.nowIso)(), userId);
        await (0, db_1.run)("DELETE FROM sessions WHERE user_id = ?", userId);
        await (0, audit_1.recordAudit)({
            action: "auth.password.reset",
            entityType: "user",
            entityId: userId,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.post("/change-password", auth_1.requireAuth, async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ currentPassword: zod_1.z.string().min(1), newPassword: passwordSchema }), req.body);
        const user = await (0, auth_2.findUserById)(req.user.id);
        if (!user || !(0, passwords_1.verifyPassword)(body.currentPassword, user.password_hash)) {
            throw (0, errors_1.unauthorized)("Your current password is incorrect.");
        }
        const problems = (0, passwords_1.passwordProblems)(body.newPassword);
        if (problems.length > 0) {
            throw new errors_1.AppError(422, "validation_failed", "Choose a stronger password.", problems.map((p) => ({ path: "newPassword", message: p })));
        }
        await (0, db_1.run)("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", (0, passwords_1.hashPassword)(body.newPassword), (0, crypto_1.nowIso)(), user.id);
        await (0, db_1.run)("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", user.id, (0, crypto_1.sha256)(req.cookies?.[config_1.COOKIE_NAME] ?? ""));
        await (0, audit_1.recordAudit)({
            actor: { id: user.id, email: user.email },
            action: "auth.password.changed",
            entityType: "user",
            entityId: user.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.post("/mfa/setup", auth_1.requireAuth, async (req, res, next) => {
    try {
        const secret = (0, passwords_1.generateTotpSecret)();
        await (0, db_1.run)("UPDATE users SET mfa_secret = ?, updated_at = ? WHERE id = ?", secret, (0, crypto_1.nowIso)(), req.user.id);
        res.json({ secret, uri: (0, passwords_1.totpUri)(secret, req.user.email) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/mfa/enable", auth_1.requireAuth, async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ code: zod_1.z.string().min(6).max(8) }), req.body);
        const user = await (0, auth_2.findUserById)(req.user.id);
        if (!user?.mfa_secret)
            throw (0, errors_1.badRequest)("Start the MFA setup first.");
        if (!(0, passwords_1.verifyTotp)(user.mfa_secret, body.code))
            throw (0, errors_1.badRequest)("That code is not valid. Try the current code.");
        await (0, db_1.run)("UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), user.id);
        await (0, audit_1.recordAudit)({
            actor: { id: user.id, email: user.email },
            action: "auth.mfa.enabled",
            entityType: "user",
            entityId: user.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.post("/mfa/disable", auth_1.requireAuth, async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ password: zod_1.z.string().min(1) }), req.body);
        const user = await (0, auth_2.findUserById)(req.user.id);
        if (!user || !(0, passwords_1.verifyPassword)(body.password, user.password_hash)) {
            throw (0, errors_1.unauthorized)("Your password is incorrect.");
        }
        await (0, db_1.run)("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, updated_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), user.id);
        const membership = await (0, db_1.get)("SELECT tenant_id FROM memberships WHERE user_id = ? LIMIT 1", user.id);
        if (membership) {
            await (0, notifications_1.notifyUser)({
                tenantId: membership.tenant_id,
                userId: user.id,
                type: "security.mfa_disabled",
                title: "Multi-factor authentication disabled",
                body: "MFA was disabled on your account. If this was not you, reset your password immediately.",
            });
        }
        await (0, audit_1.recordAudit)({
            actor: { id: user.id, email: user.email },
            action: "auth.mfa.disabled",
            entityType: "user",
            entityId: user.id,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=auth.js.map