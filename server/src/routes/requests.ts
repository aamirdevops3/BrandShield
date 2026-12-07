import { Router } from "express";
import { all, get, run, tx } from "../db";
import { config } from "../config";
import { notFound } from "../lib/errors";
import { clientIp } from "../middleware/http";
import { requireAuth, requirePermission, requireTenant } from "../middleware/auth";
import { recordAudit } from "../services/audit";
import { mailerConfigured, mailerSetupHint } from "../services/mailer";
import { captureEvidenceInBackground, emailTakedownRequests } from "../services/takedown";
import { submitTakedownForms } from "../services/takedownForm";

/**
 * Takedown requests. A request is one detection that was sent to the owner's private mailbox (REQUEST_EMAIL_TO).
 * They are emailed and also submitted to the takedown Google Form automatically (see services/takedownForm.ts); there is no approval workflow.
 */
const router = Router();

const STATUSES = ["pending", "emailed", "email_failed"] as const;
const MAX_BATCH = 25;

function maskEmail(value: string): string {
  const [name, domain] = value.split("@");
  if (!name || !domain) return "";
  return `${name.slice(0, 3)}${"*".repeat(Math.max(1, name.length - 3))}@${domain}`;
}

const LIST_SQL = `SELECT t.id, t.status, t.found_url, t.domain, t.score, t.source, t.match_id, t.scan_id,
        t.recipient_email, t.emailed_at, t.email_error, t.created_at, t.form_status, t.form_error,
        b.brand_name, a.title AS asset_title, sr.is_mock
 FROM takedown_requests t
 JOIN matches m ON m.id = t.match_id
 JOIN assets a ON a.id = m.asset_id
 JOIN brands b ON b.id = t.brand_id
 JOIN scan_results sr ON sr.id = m.scan_result_id`;

router.get("/config", requireAuth, requireTenant, requirePermission("requests.view"), (_req, res) => {
  res.json({
    emailConfigured: mailerConfigured(),
    recipient: config.requestEmailTo ? maskEmail(config.requestEmailTo) : "",
    setupHint: mailerConfigured() ? "" : mailerSetupHint(),
  });
});

router.get("/", requireAuth, requireTenant, requirePermission("requests.view"), async (req, res) => {
  const filters = ["t.tenant_id = ?"];
  const params: (string | number)[] = [req.tenant!.id];
  const status = typeof req.query.status === "string" ? req.query.status : "";
  if ((STATUSES as readonly string[]).includes(status)) {
    filters.push("t.status = ?");
    params.push(status);
  }
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q) {
    filters.push("(t.found_url ILIKE ? OR t.domain ILIKE ? OR b.brand_name ILIKE ? OR a.title ILIKE ?)");
    const like = `%${q.replace(/[%_]/g, "")}%`;
    params.push(like, like, like, like);
  }
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));
  const requests = await all(
    `${LIST_SQL} WHERE ${filters.join(" AND ")} ORDER BY t.created_at DESC, t.score DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  const counts = await get<{ total: number; pending: number; emailed: number; email_failed: number }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
            SUM(CASE WHEN status = 'emailed' THEN 1 ELSE 0 END) AS emailed,
            SUM(CASE WHEN status = 'email_failed' THEN 1 ELSE 0 END) AS email_failed
     FROM takedown_requests WHERE tenant_id = ?`,
    req.tenant!.id,
  );
  res.json({
    requests,
    counts: {
      total: counts?.total ?? 0,
      pending: counts?.pending ?? 0,
      emailed: counts?.emailed ?? 0,
      email_failed: counts?.email_failed ?? 0,
    },
    limit,
    offset,
  });
});

/** Retries every request that has not been emailed yet (pending or failed), in one message. */
router.post("/email-pending", requireAuth, requireTenant, requirePermission("requests.prepare"), async (req, res, next) => {
  try {
    const actor = { id: req.user!.id, email: req.user!.email };
    const ids = (await all<{ id: string }>(
      "SELECT id FROM takedown_requests WHERE tenant_id = ? AND status IN ('pending','email_failed') ORDER BY created_at LIMIT ?",
      req.tenant!.id,
      MAX_BATCH,
    )).map((row) => row.id);
    const outcome = await emailTakedownRequests(req.tenant!.id, ids, actor);
    await recordAudit({
      tenantId: req.tenant!.id,
      actor,
      action: "takedown.email.retry",
      entityType: "takedown_request",
      entityId: null,
      metadata: { attempted: ids.length, sent: outcome.sent, failed: outcome.failed },
      ip: clientIp(req),
    });
    if (outcome.sent > 0) void captureEvidenceInBackground(req.tenant!.id, ids, actor).catch(() => undefined);
    res.json({ attempted: ids.length, sent: outcome.sent, failed: outcome.failed, error: outcome.error ?? null });
  } catch (error) {
    next(error);
  }
});

router.get("/:id", requireAuth, requireTenant, requirePermission("requests.view"), async (req, res, next) => {
  try {
    const request = await get<Record<string, unknown>>(
      `SELECT t.*, b.brand_name, a.title AS asset_title, a.asset_type,
              (SELECT av.thumb_key FROM asset_versions av WHERE av.asset_id = a.id AND av.version = a.current_version) AS asset_thumb_key,
              sr.page_title, sr.image_url, sr.image_object_key, sr.is_mock, m.priority, m.review_status
       FROM takedown_requests t
       JOIN matches m ON m.id = t.match_id
       JOIN assets a ON a.id = m.asset_id
       JOIN brands b ON b.id = t.brand_id
       JOIN scan_results sr ON sr.id = m.scan_result_id
       WHERE t.id = ? AND t.tenant_id = ?`,
      req.params.id,
      req.tenant!.id,
    );
    if (!request) throw notFound("Takedown request not found.");
    const evidence = await all(
      `SELECT id, captured_at, capture_method, checksum_sha256, limitations
       FROM evidence_items WHERE tenant_id = ? AND match_id = ?`,
      req.tenant!.id,
      request.match_id as string,
    );
    res.json({ request, evidence });
  } catch (error) {
    next(error);
  }
});

/** Submits one request to the Google Form again (for example after adding the asset's Product URL). */
router.post("/:id/submit-form", requireAuth, requireTenant, requirePermission("requests.prepare"), async (req, res, next) => {
  try {
    const found = await get<{ id: string }>("SELECT id FROM takedown_requests WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant!.id);
    if (!found) throw notFound("Takedown request not found.");
    const outcome = await submitTakedownForms(req.tenant!.id, [found.id], { id: req.user!.id, email: req.user!.email }, { force: true });
    const request = await get<{ form_status: string | null; form_error: string | null }>(
      "SELECT form_status, form_error FROM takedown_requests WHERE id = ?",
      found.id,
    );
    res.json({ submitted: outcome.submitted > 0, formStatus: request?.form_status ?? null, error: request?.form_error ?? null });
  } catch (error) {
    next(error);
  }
});

/** Sends one request to your mailbox again (for example after fixing the SMTP settings). */
router.post("/:id/resend", requireAuth, requireTenant, requirePermission("requests.prepare"), async (req, res, next) => {
  try {
    const found = await get<{ id: string }>("SELECT id FROM takedown_requests WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant!.id);
    if (!found) throw notFound("Takedown request not found.");
    const actor = { id: req.user!.id, email: req.user!.email };
    const outcome = await emailTakedownRequests(req.tenant!.id, [found.id], actor);
    await recordAudit({
      tenantId: req.tenant!.id,
      actor,
      action: "takedown.email.resend",
      entityType: "takedown_request",
      entityId: found.id,
      metadata: { sent: outcome.sent, failed: outcome.failed },
      ip: clientIp(req),
    });
    const request = await get("SELECT * FROM takedown_requests WHERE id = ?", found.id);
    res.json({ request, sent: outcome.sent > 0, error: outcome.error ?? null });
  } catch (error) {
    next(error);
  }
});

/**
 * Deletes one request. The underlying detection is kept and goes back to Detection review as pending, so nothing
 * is lost and a person can decide again. Evidence already captured for it is kept as well.
 */
router.delete("/:id", requireAuth, requireTenant, requirePermission("requests.prepare"), async (req, res, next) => {
  try {
    const found = await get<{ id: string; match_id: string; found_url: string; status: string }>(
      "SELECT id, match_id, found_url, status FROM takedown_requests WHERE id = ? AND tenant_id = ?",
      req.params.id,
      req.tenant!.id,
    );
    if (!found) throw notFound("Takedown request not found.");
    await tx(async () => {
      await run("DELETE FROM takedown_requests WHERE id = ? AND tenant_id = ?", found.id, req.tenant!.id);
      await run(
        "UPDATE matches SET review_status = 'pending', reviewed_by = NULL, reviewed_at = NULL, review_reason = NULL, review_notes = NULL WHERE id = ? AND tenant_id = ? AND review_status = 'confirmed'",
        found.match_id,
        req.tenant!.id,
      );
    });
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "takedown.request.deleted",
      entityType: "takedown_request",
      entityId: found.id,
      metadata: { matchId: found.match_id, foundUrl: found.found_url.slice(0, 300), status: found.status },
      ip: clientIp(req),
    });
    res.json({ deleted: true });
  } catch (error) {
    next(error);
  }
});

export default router;
