import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { all, get, run } from "../db";
import { COOKIE_NAME } from "../config";
import { newId, nowIso } from "../lib/crypto";
import { forbidden, notFound, badRequest, unauthorized } from "../lib/errors";
import { parse } from "../middleware/http";
import { resolveSession } from "../services/auth";
import { absolutePath, contentTypeForKey, verifyDownload } from "../services/storage";
import { recordAudit } from "../services/audit";
import { rateLimit } from "express-rate-limit";

const router = Router();

/**
 * Cookie-authenticated private file preview. The tenant is derived from the
 * storage key and membership is checked before any bytes are served. Tenant
 * images can therefore be used in <img> tags without leaking cross-tenant data.
 */
router.get("/view", (req, res, next) => {
  try {
    const session = resolveSession(req.cookies?.[COOKIE_NAME] as string | undefined);
    if (!session) throw unauthorized("Sign in to view this file.");
    const key = String(req.query.key ?? "");
    if (!key.startsWith("tenants/")) throw badRequest("Invalid file key.");
    const tenantId = key.split("/")[1];
    const membership = get(
      "SELECT id FROM memberships WHERE tenant_id = ? AND user_id = ? AND status = 'active'",
      tenantId,
      session.id,
    );
    if (!membership) throw notFound("File not found.");
    const filePath = absolutePath(key);
    if (!fs.existsSync(filePath)) throw notFound("File not found.");
    const ext = path.extname(key).toLowerCase();
    const wantsDownload = req.query.download === "1";
    if (ext === ".html") {
      // Never render captured third-party HTML on the application origin.
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${path.basename(key)}.txt"`);
    } else {
      res.setHeader("Content-Type", contentTypeForKey(key));
      res.setHeader("Content-Disposition", `${wantsDownload ? "attachment" : "inline"}; filename="${path.basename(key)}"`);
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    next(error);
  }
});

router.get("/download", (req, res, next) => {
  try {
    const token = String(req.query.token ?? "");
    const payload = verifyDownload(token);
    const filePath = absolutePath(payload.key);
    if (!fs.existsSync(filePath)) throw notFound("File not found.");
    const filename = (payload.filename ?? path.basename(payload.key)).replace(/["\r\n]/g, "");
    res.setHeader("Content-Type", contentTypeForKey(payload.key));
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    recordAudit({
      tenantId: payload.tenantId,
      actor: { id: payload.userId, email: "signed-download" },
      action: "file.download",
      entityType: "file",
      entityId: payload.key,
      metadata: { filename },
      ip: req.ip ?? null,
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    next(error);
  }
});

/* Public abuse-report intake. Rate-limited because it is unauthenticated. */
export const publicRouter = Router();

const abuseLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
});

publicRouter.post("/abuse-reports", abuseLimiter, (req, res, next) => {
  try {
    const body = parse(
      z.object({
        reporterEmail: z.string().trim().email().max(254),
        subject: z.string().trim().min(3).max(200),
        details: z.string().trim().min(10).max(5000),
        tenantSlug: z.string().trim().max(100).optional(),
      }),
      req.body,
    );
    const tenant = body.tenantSlug
      ? get<{ id: string }>("SELECT id FROM tenants WHERE slug = ?", body.tenantSlug)
      : undefined;
    const id = newId("abuse");
    run(
      `INSERT INTO abuse_reports (id, tenant_id, reporter_email, subject, details, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
      id,
      tenant?.id ?? null,
      body.reporterEmail,
      body.subject,
      body.details,
      nowIso(),
      nowIso(),
    );
    res.status(201).json({
      ok: true,
      message:
        "Your report has been received for review. This is not a legal notice channel and does not create an attorney-client relationship.",
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Short-lived signed link so an external visual-search provider (SerpApi Google
 * Lens) can fetch a protected asset image. The signed token is the credential.
 */
publicRouter.get("/asset/:token", (req, res, next) => {
  try {
    const payload = verifyDownload(String(req.params.token ?? "").replace(/\.(jpe?g|png|webp)$/i, ""));
    const filePath = absolutePath(payload.key);
    if (!fs.existsSync(filePath)) throw notFound("File not found.");
    res.setHeader("Content-Type", contentTypeForKey(payload.key));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    next(error);
  }
});

export default router;
