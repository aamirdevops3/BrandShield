"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.publicUser = publicUser;
exports.findUserByEmail = findUserByEmail;
exports.findUserById = findUserById;
exports.createUser = createUser;
exports.createSession = createSession;
exports.resolveSession = resolveSession;
exports.destroySession = destroySession;
exports.destroyAllSessions = destroyAllSessions;
exports.createEmailToken = createEmailToken;
exports.consumeEmailToken = consumeEmailToken;
exports.listMembershipsForUser = listMembershipsForUser;
exports.sessionCookieOptions = sessionCookieOptions;
exports.issueMfaChallenge = issueMfaChallenge;
exports.verifyMfaChallenge = verifyMfaChallenge;
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const config_1 = require("../config");
const errors_1 = require("../lib/errors");
function publicUser(row) {
    return {
        id: String(row.id),
        email: String(row.email),
        displayName: String(row.display_name),
        isPlatformAdmin: Number(row.is_platform_admin) === 1,
        emailVerifiedAt: row.email_verified_at ?? null,
        mfaEnabled: Number(row.mfa_enabled) === 1,
        status: String(row.status),
    };
}
async function findUserByEmail(email) {
    return await (0, db_1.get)("SELECT * FROM users WHERE lower(email) = lower(?)", email.trim());
}
async function findUserById(id) {
    return await (0, db_1.get)("SELECT * FROM users WHERE id = ?", id);
}
async function createUser(input) {
    const id = (0, crypto_1.newId)("usr");
    const timestamp = (0, crypto_1.nowIso)();
    await (0, db_1.run)(`INSERT INTO users (id, email, password_hash, display_name, status, is_platform_admin, notification_prefs_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`, id, input.email.trim(), input.passwordHash, input.displayName.trim(), input.isPlatformAdmin ? 1 : 0, JSON.stringify({ emailNotifications: true }), timestamp, timestamp);
    return await findUserById(id);
}
async function createSession(userId, meta) {
    const token = (0, crypto_1.randomToken)(32);
    const expiresAt = (0, crypto_1.addDays)(new Date(), config_1.config.sessionTtlDays).toISOString();
    await (0, db_1.run)(`INSERT INTO sessions (id, user_id, token_hash, user_agent, ip, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`, (0, crypto_1.newId)("ses"), userId, (0, crypto_1.sha256)(token), meta.userAgent?.slice(0, 300) ?? null, meta.ip ?? null, expiresAt, (0, crypto_1.nowIso)());
    return { token, expiresAt };
}
async function resolveSession(token) {
    if (!token)
        return null;
    const row = await (0, db_1.get)(`SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`, (0, crypto_1.sha256)(token));
    if (!row)
        return null;
    if (new Date(row.expires_at) < new Date()) {
        await (0, db_1.run)("DELETE FROM sessions WHERE token_hash = ?", (0, crypto_1.sha256)(token));
        return null;
    }
    if (row.status !== "active")
        return null;
    return row;
}
async function destroySession(token) {
    if (!token)
        return;
    await (0, db_1.run)("DELETE FROM sessions WHERE token_hash = ?", (0, crypto_1.sha256)(token));
}
async function destroyAllSessions(userId) {
    await (0, db_1.run)("DELETE FROM sessions WHERE user_id = ?", userId);
    await (0, db_1.run)("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, updated_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), userId);
}
async function createEmailToken(userId, kind) {
    const token = (0, crypto_1.randomToken)(24);
    await (0, db_1.run)(`INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`, (0, crypto_1.newId)("tok"), userId, kind, (0, crypto_1.sha256)(token), (0, crypto_1.addMinutes)(new Date(), kind === "verify_email" ? 60 * 24 : 60).toISOString(), (0, crypto_1.nowIso)());
    return token;
}
async function consumeEmailToken(token, kind) {
    const row = await (0, db_1.get)("SELECT * FROM email_tokens WHERE token_hash = ? AND kind = ?", (0, crypto_1.sha256)(token), kind);
    if (!row || row.used_at || new Date(row.expires_at) < new Date()) {
        throw new errors_1.AppError(400, "bad_request", "This link is invalid or has expired. Request a new one.");
    }
    await (0, db_1.run)("UPDATE email_tokens SET used_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), row.id);
    return { userId: row.user_id };
}
async function listMembershipsForUser(userId) {
    return await (0, db_1.all)(`SELECT t.id AS tenant_id, t.name, t.slug, t.plan_id, t.status, t.trial_ends_at, m.role
     FROM memberships m JOIN tenants t ON t.id = m.tenant_id
     WHERE m.user_id = ? AND m.status = 'active' AND t.status != 'suspended'
       ${config_1.config.singleCompany ? "AND t.id = (SELECT id FROM tenants ORDER BY created_at ASC, id ASC LIMIT 1)" : ""}
     ORDER BY t.name`, userId);
}
function sessionCookieOptions() {
    return {
        httpOnly: true,
        sameSite: "lax",
        secure: config_1.config.isProd,
        maxAge: config_1.config.sessionTtlDays * 24 * 60 * 60 * 1000,
        path: "/",
    };
}
/* ------------------------------- MFA challenge ---------------------------- */
function issueMfaChallenge(userId) {
    const payload = Buffer.from(JSON.stringify({ userId, exp: Math.floor(Date.now() / 1000) + 10 * 60 })).toString("base64url");
    return `${payload}.${(0, crypto_1.hmac)(payload, config_1.config.sessionSecret)}`;
}
function verifyMfaChallenge(challenge) {
    const [payload, signature] = (challenge ?? "").split(".");
    if (!payload || !signature || !(0, crypto_1.safeEqual)(signature, (0, crypto_1.hmac)(payload, config_1.config.sessionSecret))) {
        throw (0, errors_1.unauthorized)("The verification challenge is invalid. Sign in again.");
    }
    try {
        const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (!parsed.userId || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
            throw (0, errors_1.unauthorized)("The verification challenge has expired. Sign in again.");
        }
        return parsed.userId;
    }
    catch (error) {
        if (error instanceof errors_1.AppError)
            throw error;
        throw (0, errors_1.unauthorized)("The verification challenge is invalid. Sign in again.");
    }
}
//# sourceMappingURL=auth.js.map