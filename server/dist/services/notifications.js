"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.enqueueEmail = enqueueEmail;
exports.notifyUser = notifyUser;
exports.notifyRoles = notifyRoles;
exports.notifyHighPriorityDetection = notifyHighPriorityDetection;
exports.listNotifications = listNotifications;
exports.countUnread = countUnread;
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
/**
 * Transactional email adapter. The default "outbox" adapter stores messages in
 * the database so local development and tests never send real email. A
 * production adapter (SES/Postmark/etc.) must verify the sending domain.
 */
function enqueueEmail(message) {
    const id = (0, crypto_1.newId)("eml");
    (0, db_1.run)(`INSERT INTO email_outbox (id, tenant_id, to_email, subject, body, template, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)`, id, message.tenantId ?? null, message.to, message.subject, message.body, message.template, (0, crypto_1.nowIso)());
    return id;
}
function notifyUser(input) {
    const id = (0, crypto_1.newId)("ntf");
    (0, db_1.run)(`INSERT INTO notifications (id, tenant_id, user_id, type, title, body, link, delivery_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'in_app', ?)`, id, input.tenantId, input.userId, input.type, input.title, input.body ?? null, input.link ?? null, (0, crypto_1.nowIso)());
    return id;
}
function notifyRoles(tenantId, input, options = {}) {
    const roles = options.roles ?? ["owner", "manager", "reviewer", "legal_approver"];
    const placeholders = roles.map(() => "?").join(",");
    const members = (0, db_1.all)(`SELECT m.user_id, u.email, u.display_name, u.notification_prefs_json
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = ? AND m.status = 'active' AND u.status = 'active' AND m.role IN (${placeholders})`, tenantId, ...roles);
    let count = 0;
    for (const member of members) {
        if (options.excludeUserId && member.user_id === options.excludeUserId)
            continue;
        notifyUser({ ...input, tenantId, userId: member.user_id });
        count += 1;
        if (options.email) {
            let prefs = {};
            try {
                prefs = JSON.parse(member.notification_prefs_json);
            }
            catch {
                prefs = {};
            }
            if (prefs.emailNotifications !== false) {
                enqueueEmail({
                    tenantId,
                    to: member.email,
                    subject: options.email.subject,
                    body: options.email.body,
                    template: options.email.template,
                });
            }
        }
    }
    return count;
}
function notifyHighPriorityDetection(tenantId, brandName, matchId, score) {
    const settingsRow = (0, db_1.get)("SELECT settings_json FROM tenants WHERE id = ?", tenantId);
    let settings = {};
    try {
        settings = JSON.parse(settingsRow?.settings_json ?? "{}");
    }
    catch {
        settings = {};
    }
    if (settings.notifyHighPriority === false)
        return;
    notifyRoles(tenantId, {
        type: "detection.high_priority",
        title: `High-priority candidate match for ${brandName}`,
        body: `A new discovery candidate scored ${score}/100 similarity. This is a lead requiring human review — not a legal finding.`,
        link: `/detections/${matchId}`,
    }, { roles: ["owner", "manager", "reviewer"], email: undefined });
}
function listNotifications(userId, tenantId, limit = 30) {
    return (0, db_1.all)(`SELECT * FROM notifications WHERE user_id = ? AND tenant_id = ? ORDER BY created_at DESC LIMIT ?`, userId, tenantId, limit);
}
function countUnread(userId, tenantId) {
    return ((0, db_1.get)("SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND tenant_id = ? AND read_at IS NULL", userId, tenantId)?.count ?? 0);
}
//# sourceMappingURL=notifications.js.map