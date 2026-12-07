"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const http_1 = require("../middleware/http");
const auth_1 = require("../middleware/auth");
const notifications_1 = require("../services/notifications");
const router = (0, express_1.Router)();
router.get("/", auth_1.requireAuth, auth_1.requireTenant, async (req, res) => {
    res.json({
        notifications: await (0, notifications_1.listNotifications)(req.user.id, req.tenant.id),
        unread: await (0, notifications_1.countUnread)(req.user.id, req.tenant.id),
    });
});
router.post("/:id/read", auth_1.requireAuth, auth_1.requireTenant, async (req, res, next) => {
    try {
        const notification = await (0, db_1.get)("SELECT id FROM notifications WHERE id = ? AND user_id = ? AND tenant_id = ?", req.params.id, req.user.id, req.tenant.id);
        if (!notification)
            throw (0, errors_1.notFound)("Notification not found.");
        await (0, db_1.run)("UPDATE notifications SET read_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), req.params.id);
        res.json({ ok: true, unread: await (0, notifications_1.countUnread)(req.user.id, req.tenant.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/read-all", auth_1.requireAuth, auth_1.requireTenant, async (req, res) => {
    await (0, db_1.run)("UPDATE notifications SET read_at = ? WHERE user_id = ? AND tenant_id = ? AND read_at IS NULL", (0, crypto_1.nowIso)(), req.user.id, req.tenant.id);
    res.json({ ok: true, unread: 0 });
});
router.patch("/preferences", auth_1.requireAuth, async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({ emailNotifications: zod_1.z.boolean() }), req.body);
        const user = await (0, db_1.get)("SELECT notification_prefs_json FROM users WHERE id = ?", req.user.id);
        let prefs = {};
        try {
            prefs = JSON.parse(user?.notification_prefs_json ?? "{}");
        }
        catch {
            prefs = {};
        }
        prefs.emailNotifications = body.emailNotifications;
        await (0, db_1.run)("UPDATE users SET notification_prefs_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(prefs), (0, crypto_1.nowIso)(), req.user.id);
        res.json({ ok: true, preferences: prefs });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=notifications.js.map