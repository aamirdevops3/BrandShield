"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const http_1 = require("../middleware/http");
const auth_1 = require("../middleware/auth");
const audit_1 = require("../services/audit");
const permissions_1 = require("../lib/permissions");
const takedown_1 = require("../services/takedown");
const router = (0, express_1.Router)();
const REVIEW_STATUSES = [
    "confirmed",
    "false_positive",
    "authorized",
    "needs_info",
    "duplicate",
    "escalated",
];
router.get("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("matches.view"), async (req, res) => {
    const filters = ["m.tenant_id = ?"];
    const params = [req.tenant.id];
    if (req.query.status) {
        filters.push("m.review_status = ?");
        params.push(req.query.status);
    }
    if (req.query.priority) {
        filters.push("m.priority = ?");
        params.push(req.query.priority);
    }
    if (req.query.brandId) {
        filters.push("a.brand_id = ?");
        params.push(req.query.brandId);
    }
    if (req.query.assetId) {
        filters.push("m.asset_id = ?");
        params.push(req.query.assetId);
    }
    if (req.query.domain) {
        filters.push("sr.domain = ?");
        params.push(req.query.domain);
    }
    if (req.query.minScore) {
        filters.push("m.score >= ?");
        params.push(Number(req.query.minScore));
    }
    if (req.query.from) {
        filters.push("m.created_at >= ?");
        params.push(`${req.query.from}T00:00:00.000Z`);
    }
    if (req.query.to) {
        filters.push("m.created_at <= ?");
        params.push(`${req.query.to}T23:59:59.999Z`);
    }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 60)));
    const offset = Math.max(0, Number(req.query.offset ?? 0));
    const matches = await (0, db_1.all)(`SELECT m.*, a.title AS asset_title,
            (SELECT av.thumb_key FROM asset_versions av WHERE av.asset_id = a.id AND av.version = a.current_version) AS asset_thumb_key,
            a.asset_type,
            sr.found_url, sr.domain, sr.page_title, sr.image_url, sr.image_object_key, sr.is_mock, sr.discovered_at,
            s.id AS scan_id, s.provider, b.id AS brand_id, b.brand_name,
            (SELECT t.id FROM takedown_requests t WHERE t.match_id = m.id) AS takedown_request_id,
            (SELECT t.status FROM takedown_requests t WHERE t.match_id = m.id) AS takedown_status,
            u.display_name AS reviewer_name
     FROM matches m
     JOIN assets a ON a.id = m.asset_id
     JOIN scan_results sr ON sr.id = m.scan_result_id
     JOIN scans s ON s.id = sr.scan_id
     JOIN brands b ON b.id = a.brand_id
     LEFT JOIN users u ON u.id = m.reviewed_by
     WHERE ${filters.join(" AND ")} ORDER BY m.score DESC, m.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
    const stats = await (0, db_1.get)(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN review_status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN review_status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
      SUM(CASE WHEN review_status = 'false_positive' THEN 1 ELSE 0 END) AS false_positive,
      SUM(CASE WHEN review_status = 'authorized' THEN 1 ELSE 0 END) AS authorized,
      SUM(CASE WHEN priority = 'high' AND review_status = 'pending' THEN 1 ELSE 0 END) AS high_pending,
      AVG(CASE WHEN reviewed_at IS NOT NULL THEN EXTRACT(EPOCH FROM (reviewed_at::timestamptz - created_at::timestamptz)) / 60 END) AS avg_review_minutes
     FROM matches WHERE tenant_id = ?`, req.tenant.id);
    res.json({ matches, stats, limit, offset });
});
router.get("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("matches.view"), async (req, res, next) => {
    try {
        const match = await (0, db_1.get)(`SELECT m.*, a.title AS asset_title, a.asset_type, a.description AS asset_description,
              a.rights_notes, a.width AS asset_width, a.height AS asset_height,
              av.object_key AS asset_object_key, av.thumb_key AS asset_thumb_key,
              av.checksum_sha256 AS asset_checksum, av.version AS asset_version,
              sr.found_url, sr.domain, sr.page_title, sr.image_url, sr.image_object_key, sr.is_mock,
              sr.raw_json, sr.discovered_at, s.id AS scan_id, s.provider, s.provider_is_mock,
              b.id AS brand_id, b.brand_name, u.display_name AS reviewer_name,
              (SELECT t.id FROM takedown_requests t WHERE t.match_id = m.id) AS takedown_request_id,
              (SELECT t.status FROM takedown_requests t WHERE t.match_id = m.id) AS takedown_status
       FROM matches m
       JOIN assets a ON a.id = m.asset_id
       JOIN asset_versions av ON av.asset_id = a.id AND av.version = a.current_version
       JOIN scan_results sr ON sr.id = m.scan_result_id
       JOIN scans s ON s.id = sr.scan_id
       JOIN brands b ON b.id = a.brand_id
       LEFT JOIN users u ON u.id = m.reviewed_by
       WHERE m.id = ? AND m.tenant_id = ?`, req.params.id, req.tenant.id);
        if (!match)
            throw (0, errors_1.notFound)("Match not found.");
        const evidence = await (0, db_1.all)(`SELECT e.id, e.captured_at, e.capture_method, e.checksum_sha256, e.limitations
       FROM evidence_items e WHERE e.tenant_id = ? AND e.match_id = ?`, req.tenant.id, req.params.id);
        res.json({ match: { ...match, signals: JSON.parse(match.signals_json) }, evidence });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/:id/review", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("matches.review"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({
            status: zod_1.z.enum(REVIEW_STATUSES),
            reason: zod_1.z.string().trim().min(4).max(500),
            notes: zod_1.z.string().trim().max(2000).optional(),
        }), req.body);
        const match = await (0, db_1.get)("SELECT id, review_status, asset_id, scan_result_id, score FROM matches WHERE id = ? AND tenant_id = ?", req.params.id, req.tenant.id);
        if (!match)
            throw (0, errors_1.notFound)("Match not found.");
        const locked = await (0, db_1.get)("SELECT id, status FROM takedown_requests WHERE match_id = ? AND tenant_id = ?", match.id, req.tenant.id);
        if (locked) {
            throw (0, errors_1.conflict)("This detection already has a takedown request, so its review can no longer be changed.");
        }
        if (match.review_status === body.status) {
            throw (0, errors_1.badRequest)("That is already the review status for this detection.");
        }
        await (0, db_1.run)("UPDATE matches SET review_status = ?, reviewed_by = ?, reviewed_at = ?, review_reason = ?, review_notes = ? WHERE id = ?", body.status, req.user.id, (0, crypto_1.nowIso)(), body.reason, body.notes ?? null, match.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "match.reviewed",
            entityType: "match",
            entityId: match.id,
            metadata: {
                before: match.review_status,
                after: body.status,
                reason: body.reason,
                score: match.score,
                scanResultId: match.scan_result_id,
            },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({
            match: await (0, db_1.get)(`SELECT m.*, u.display_name AS reviewer_name FROM matches m LEFT JOIN users u ON u.id = m.reviewed_by
         WHERE m.id = ?`, match.id),
        });
    }
    catch (error) {
        next(error);
    }
});
/**
 * The two-option human decision for a detection in Detection Review: send it to a takedown request
 * (confirms it and creates a pending request; nothing is emailed until Send email is pressed) or do not send it.
 */
router.post("/:id/takedown", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("matches.review"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({
            decision: zod_1.z.enum(["send", "skip"]),
            reason: zod_1.z.string().trim().min(4).max(500),
            notes: zod_1.z.string().trim().max(2000).optional(),
        }), req.body);
        const actor = { id: req.user.id, email: req.user.email };
        if (body.decision === "send") {
            if (!(0, permissions_1.can)(req.tenant.role, "requests.prepare")) {
                throw (0, errors_1.badRequest)("Your role cannot create takedown requests.");
            }
            const result = await (0, takedown_1.sendMatchToTakedown)({
                tenantId: req.tenant.id,
                actor,
                matchId: req.params.id,
                reason: body.reason,
                notes: body.notes,
                ip: (0, http_1.clientIp)(req),
            });
            res.status(201).json({
                decision: "send",
                requestId: result.requestId,
            });
            return;
        }
        await (0, takedown_1.declineTakedown)({
            tenantId: req.tenant.id,
            actor,
            matchId: req.params.id,
            reason: body.reason,
            notes: body.notes,
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ decision: "skip" });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=matches.js.map