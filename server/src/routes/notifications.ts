import { Router } from "express";
import { z } from "zod";
import { get, run } from "../db";
import { nowIso } from "../lib/crypto";
import { badRequest, notFound } from "../lib/errors";
import { parse } from "../middleware/http";
import { requireAuth, requireTenant } from "../middleware/auth";
import { countUnread, listNotifications } from "../services/notifications";

const router = Router();

router.get("/", requireAuth, requireTenant, (req, res) => {
  res.json({
    notifications: listNotifications(req.user!.id, req.tenant!.id),
    unread: countUnread(req.user!.id, req.tenant!.id),
  });
});

router.post("/:id/read", requireAuth, requireTenant, (req, res, next) => {
  try {
    const notification = get(
      "SELECT id FROM notifications WHERE id = ? AND user_id = ? AND tenant_id = ?",
      req.params.id,
      req.user!.id,
      req.tenant!.id,
    );
    if (!notification) throw notFound("Notification not found.");
    run("UPDATE notifications SET read_at = ? WHERE id = ?", nowIso(), req.params.id);
    res.json({ ok: true, unread: countUnread(req.user!.id, req.tenant!.id) });
  } catch (error) {
    next(error);
  }
});

router.post("/read-all", requireAuth, requireTenant, (req, res) => {
  run(
    "UPDATE notifications SET read_at = ? WHERE user_id = ? AND tenant_id = ? AND read_at IS NULL",
    nowIso(),
    req.user!.id,
    req.tenant!.id,
  );
  res.json({ ok: true, unread: 0 });
});

router.patch("/preferences", requireAuth, (req, res, next) => {
  try {
    const body = parse(z.object({ emailNotifications: z.boolean() }), req.body);
    const user = get<{ notification_prefs_json: string }>(
      "SELECT notification_prefs_json FROM users WHERE id = ?",
      req.user!.id,
    );
    let prefs: Record<string, unknown> = {};
    try {
      prefs = JSON.parse(user?.notification_prefs_json ?? "{}") as Record<string, unknown>;
    } catch {
      prefs = {};
    }
    prefs.emailNotifications = body.emailNotifications;
    run("UPDATE users SET notification_prefs_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(prefs), nowIso(), req.user!.id);
    res.json({ ok: true, preferences: prefs });
  } catch (error) {
    next(error);
  }
});

export default router;
