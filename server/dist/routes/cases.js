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
const takedown_1 = require("../services/takedown");
const evidence_1 = require("../services/evidence");
const storage_1 = require("../services/storage");
const notifications_1 = require("../services/notifications");
const router = (0, express_1.Router)();
const CASE_STATUSES = ["open", "investigating", "preparing_request", "awaiting_response", "resolved", "closed"];
const ACTIVE_REQUEST_STATUSES = [
    "draft",
    "ready_for_approval",
    "approved",
    "submitted",
    "submission_unconfirmed",
    "acknowledged",
    "more_info_requested",
];
function caseForTenant(tenantId, caseId) {
    const row = (0, db_1.get)(`SELECT c.*, b.brand_name, u.display_name AS owner_name
     FROM cases c JOIN brands b ON b.id = c.brand_id LEFT JOIN users u ON u.id = c.owner_user_id
     WHERE c.id = ? AND c.tenant_id = ?`, caseId, tenantId);
    if (!row)
        throw (0, errors_1.notFound)("Case not found.");
    return row;
}
router.get("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.view"), (req, res) => {
    const filters = ["c.tenant_id = ?"];
    const params = [req.tenant.id];
    if (req.query.status) {
        filters.push("c.status = ?");
        params.push(req.query.status);
    }
    if (req.query.brandId) {
        filters.push("c.brand_id = ?");
        params.push(req.query.brandId);
    }
    if (req.query.priority) {
        filters.push("c.priority = ?");
        params.push(req.query.priority);
    }
    if (req.query.owner) {
        filters.push("c.owner_user_id = ?");
        params.push(req.query.owner);
    }
    const cases = (0, db_1.all)(`SELECT c.*, b.brand_name, u.display_name AS owner_name,
       (SELECT COUNT(*) FROM case_detections cd WHERE cd.case_id = c.id) AS detection_count,
       (SELECT COUNT(*) FROM evidence_items e WHERE e.case_id = c.id) AS evidence_count,
       (SELECT COUNT(*) FROM requests r WHERE r.case_id = c.id) AS request_count,
       (SELECT r.status FROM requests r WHERE r.case_id = c.id ORDER BY r.created_at DESC LIMIT 1) AS latest_request_status
     FROM cases c JOIN brands b ON b.id = c.brand_id LEFT JOIN users u ON u.id = c.owner_user_id
     WHERE ${filters.join(" AND ")} ORDER BY
       CASE c.status WHEN 'open' THEN 1 WHEN 'investigating' THEN 2 WHEN 'preparing_request' THEN 3
         WHEN 'awaiting_response' THEN 4 ELSE 5 END,
       c.updated_at DESC LIMIT 200`, ...params);
    const stats = (0, db_1.get)(`SELECT COUNT(*) AS total,
       SUM(CASE WHEN status NOT IN ('resolved','closed') THEN 1 ELSE 0 END) AS active,
       SUM(CASE WHEN status = 'awaiting_response' THEN 1 ELSE 0 END) AS awaiting,
       SUM(CASE WHEN status IN ('resolved','closed') THEN 1 ELSE 0 END) AS resolved
     FROM cases WHERE tenant_id = ?`, req.tenant.id);
    res.json({ cases, stats });
});
const createSchema = zod_1.z.object({
    brandId: zod_1.z.string().min(3),
    title: zod_1.z.string().trim().min(4).max(200),
    summary: zod_1.z.string().trim().max(3000).optional(),
    priority: zod_1.z.enum(["high", "medium", "low"]).default("medium"),
    matchIds: zod_1.z.array(zod_1.z.string().min(3)).min(1).max(50),
});
router.post("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.manage"), (req, res, next) => {
    try {
        const body = (0, http_1.parse)(createSchema, req.body);
        const brand = (0, db_1.get)("SELECT id, brand_name FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant.id);
        if (!brand)
            throw (0, errors_1.badRequest)("Select a brand in this organization.");
        const seen = new Set();
        for (const matchId of body.matchIds) {
            if (seen.has(matchId))
                throw (0, errors_1.badRequest)("A detection was listed twice.");
            seen.add(matchId);
            const match = (0, db_1.get)("SELECT id, review_status, asset_id FROM matches WHERE id = ? AND tenant_id = ?", matchId, req.tenant.id);
            if (!match)
                throw (0, errors_1.badRequest)("One of the selected detections does not exist in this organization.");
            if (match.review_status !== "confirmed") {
                throw (0, errors_1.badRequest)("Only detections marked 'Confirmed for investigation' can be added to a case.");
            }
            const existing = (0, db_1.get)("SELECT case_id FROM case_detections WHERE match_id = ?", matchId);
            if (existing)
                throw (0, errors_1.badRequest)("One of the selected detections is already attached to another case.");
        }
        const caseId = (0, crypto_1.newId)("cas");
        const timestamp = (0, crypto_1.nowIso)();
        let caseNumber = "";
        (0, db_1.tx)(() => {
            caseNumber = (0, takedown_1.nextCaseNumber)();
            (0, db_1.run)(`INSERT INTO cases (id, tenant_id, brand_id, case_number, title, summary, status, priority,
           owner_user_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'investigating', ?, ?, ?, ?, ?)`, caseId, req.tenant.id, body.brandId, caseNumber, body.title, body.summary || null, body.priority, req.user.id, req.user.id, timestamp, timestamp);
            for (const matchId of body.matchIds) {
                (0, db_1.run)("INSERT INTO case_detections (case_id, match_id, added_by, created_at) VALUES (?, ?, ?, ?)", caseId, matchId, req.user.id, timestamp);
            }
        });
        (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "case.created",
            entityType: "case",
            entityId: caseId,
            metadata: { caseNumber, brandId: body.brandId, matchIds: body.matchIds, priority: body.priority },
            ip: (0, http_1.clientIp)(req),
        });
        (0, notifications_1.notifyRoles)(req.tenant.id, {
            type: "case.created",
            title: `Case ${caseNumber} opened for ${brand.brand_name}`,
            body: body.title,
            link: `/cases/${caseId}`,
        }, { roles: ["owner", "manager", "legal_approver"], excludeUserId: req.user.id });
        res.status(201).json({ case: caseForTenant(req.tenant.id, caseId) });
    }
    catch (error) {
        next(error);
    }
});
router.get("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.view"), (req, res, next) => {
    try {
        const caseRow = caseForTenant(req.tenant.id, req.params.id);
        const detections = (0, db_1.all)(`SELECT m.id, m.score, m.priority, m.signals_json, m.model_version, m.review_status,
              m.review_reason, m.review_notes, m.reviewed_at, m.created_at,
              sr.found_url, sr.domain, sr.page_title, sr.image_url, sr.image_object_key, sr.is_mock,
              sr.discovered_at, a.id AS asset_id, a.title AS asset_title, a.asset_type,
              av.thumb_key AS asset_thumb_key,
              e.id AS evidence_id, e.captured_at AS evidence_captured_at, e.capture_method
       FROM case_detections cd
       JOIN matches m ON m.id = cd.match_id
       JOIN scan_results sr ON sr.id = m.scan_result_id
       JOIN assets a ON a.id = m.asset_id
       JOIN asset_versions av ON av.asset_id = a.id AND av.version = a.current_version
       LEFT JOIN evidence_items e ON e.case_id = cd.case_id AND e.match_id = m.id
       WHERE cd.case_id = ? AND m.tenant_id = ? ORDER BY m.score DESC`, req.params.id, req.tenant.id);
        const evidence = (0, evidence_1.listEvidence)(req.tenant.id, req.params.id);
        const requests = (0, db_1.all)(`SELECT r.*,
        (SELECT COUNT(*) FROM request_urls ru WHERE ru.request_id = r.id) AS url_count,
        u.display_name AS approver_name,
        (SELECT decision FROM approvals a WHERE a.request_id = r.id ORDER BY decided_at DESC LIMIT 1) AS latest_decision
       FROM requests r LEFT JOIN users u ON u.id = r.assigned_approver_id
       WHERE r.tenant_id = ? AND r.case_id = ? ORDER BY r.created_at DESC`, req.tenant.id, req.params.id);
        const notes = (0, db_1.all)(`SELECT n.*, u.display_name AS author_name FROM case_notes n LEFT JOIN users u ON u.id = n.author_id
       WHERE n.tenant_id = ? AND n.case_id = ? ORDER BY n.created_at DESC`, req.tenant.id, req.params.id);
        const communications = (0, db_1.all)(`SELECT c.*, u.display_name AS author_name FROM communications c LEFT JOIN users u ON u.id = c.created_by
       WHERE c.tenant_id = ? AND c.case_id = ? ORDER BY c.occurred_at DESC`, req.tenant.id, req.params.id);
        const members = (0, db_1.all)(`SELECT m.user_id, m.role, u.display_name, u.email FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ? AND m.status = 'active' ORDER BY u.display_name`, req.tenant.id);
        const timeline = (0, db_1.all)(`SELECT id, action, actor_email, entity_type, entity_id, metadata_json, created_at
       FROM audit_logs WHERE tenant_id = ? AND (entity_id = ? OR metadata_json LIKE ?)
       ORDER BY created_at DESC LIMIT 200`, req.tenant.id, req.params.id, `%${req.params.id}%`);
        res.json({
            case: caseRow,
            detections: detections.map((row) => ({ ...row, signals: JSON.parse(String(row.signals_json)) })),
            evidence,
            requests,
            notes,
            communications,
            members,
            timeline,
        });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.manage"), (req, res, next) => {
    try {
        const existing = caseForTenant(req.tenant.id, req.params.id);
        const body = (0, http_1.parse)(zod_1.z.object({
            title: zod_1.z.string().trim().min(4).max(200).optional(),
            summary: zod_1.z.string().trim().max(3000).optional(),
            priority: zod_1.z.enum(["high", "medium", "low"]).optional(),
            status: zod_1.z.enum(CASE_STATUSES).optional(),
            ownerUserId: zod_1.z.string().nullable().optional(),
            closedReason: zod_1.z.string().trim().max(1000).optional(),
        }), req.body);
        if (body.status && ["resolved", "closed"].includes(body.status)) {
            const active = (0, db_1.get)(`SELECT COUNT(*) AS count FROM requests WHERE tenant_id = ? AND case_id = ?
         AND status IN (${ACTIVE_REQUEST_STATUSES.map(() => "?").join(",")})`, req.tenant.id, req.params.id, ...ACTIVE_REQUEST_STATUSES);
            if ((active?.count ?? 0) > 0) {
                throw (0, errors_1.conflict)("Close or complete the active takedown requests before resolving this case.");
            }
            if (body.status === "closed" && !body.closedReason) {
                throw (0, errors_1.badRequest)("A closure reason is required when closing a case.");
            }
        }
        if (body.ownerUserId) {
            const member = (0, db_1.get)("SELECT id FROM memberships WHERE tenant_id = ? AND user_id = ? AND status = 'active'", req.tenant.id, body.ownerUserId);
            if (!member)
                throw (0, errors_1.badRequest)("The case owner must be an active member of this organization.");
        }
        (0, db_1.run)(`UPDATE cases SET title = COALESCE(?, title), summary = COALESCE(?, summary), priority = COALESCE(?, priority),
         status = COALESCE(?, status), owner_user_id = ?, closed_reason = COALESCE(?, closed_reason), updated_at = ?
       WHERE id = ? AND tenant_id = ?`, body.title ?? null, body.summary ?? null, body.priority ?? null, body.status ?? null, body.ownerUserId === undefined ? (existing.owner_user_id ?? null) : body.ownerUserId, body.closedReason ?? null, (0, crypto_1.nowIso)(), req.params.id, req.tenant.id);
        (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "case.updated",
            entityType: "case",
            entityId: req.params.id,
            metadata: {
                before: { status: existing.status, priority: existing.priority, title: existing.title },
                after: body,
            },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ case: caseForTenant(req.tenant.id, req.params.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/detections", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.manage"), (req, res, next) => {
    try {
        const existing = caseForTenant(req.tenant.id, req.params.id);
        if (existing.status === "closed")
            throw (0, errors_1.badRequest)("Reopen the case before adding detections.");
        const body = (0, http_1.parse)(zod_1.z.object({ matchIds: zod_1.z.array(zod_1.z.string()).min(1).max(50) }), req.body);
        const added = [];
        for (const matchId of body.matchIds) {
            const match = (0, db_1.get)("SELECT id, review_status FROM matches WHERE id = ? AND tenant_id = ?", matchId, req.tenant.id);
            if (!match)
                throw (0, errors_1.badRequest)("Detection not found in this organization.");
            if (match.review_status !== "confirmed")
                throw (0, errors_1.badRequest)("Only confirmed detections can be added.");
            const attached = (0, db_1.get)("SELECT case_id FROM case_detections WHERE match_id = ?", matchId);
            if (attached)
                throw (0, errors_1.badRequest)("A detection is already attached to a case.");
            (0, db_1.run)("INSERT INTO case_detections (case_id, match_id, added_by, created_at) VALUES (?, ?, ?, ?)", req.params.id, matchId, req.user.id, (0, crypto_1.nowIso)());
            added.push(matchId);
        }
        (0, db_1.run)("UPDATE cases SET updated_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), req.params.id);
        (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "case.detections.added",
            entityType: "case",
            entityId: req.params.id,
            metadata: { matchIds: added },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ added });
    }
    catch (error) {
        next(error);
    }
});
router.delete("/:id/detections/:matchId", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.manage"), (req, res, next) => {
    try {
        caseForTenant(req.tenant.id, req.params.id);
        const used = (0, db_1.get)(`SELECT ru.id FROM request_urls ru JOIN requests r ON r.id = ru.request_id
         WHERE ru.match_id = ? AND r.case_id = ? LIMIT 1`, req.params.matchId, req.params.id);
        if (used)
            throw (0, errors_1.conflict)("This detection is referenced by a request. Reopen or revise the request first.");
        const evidence = (0, db_1.get)("SELECT id FROM evidence_items WHERE case_id = ? AND match_id = ?", req.params.id, req.params.matchId);
        if (evidence)
            throw (0, errors_1.conflict)("Evidence has been captured for this detection. Retain it or remove the evidence through the retention process.");
        (0, db_1.run)("DELETE FROM case_detections WHERE case_id = ? AND match_id = ? AND EXISTS (SELECT 1 FROM cases WHERE id = ? AND tenant_id = ?)", req.params.id, req.params.matchId, req.params.id, req.tenant.id);
        (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "case.detection.removed",
            entityType: "case",
            entityId: req.params.id,
            metadata: { matchId: req.params.matchId },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ ok: true });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/notes", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.manage"), (req, res, next) => {
    try {
        caseForTenant(req.tenant.id, req.params.id);
        const body = (0, http_1.parse)(zod_1.z.object({ body: zod_1.z.string().trim().min(2).max(5000) }), req.body);
        const id = (0, crypto_1.newId)("not");
        (0, db_1.run)("INSERT INTO case_notes (id, tenant_id, case_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)", id, req.tenant.id, req.params.id, req.user.id, body.body, (0, crypto_1.nowIso)());
        (0, db_1.run)("UPDATE cases SET updated_at = ? WHERE id = ?", (0, crypto_1.nowIso)(), req.params.id);
        (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "case.note.added",
            entityType: "case",
            entityId: req.params.id,
            metadata: { noteId: id },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ note: (0, db_1.get)("SELECT * FROM case_notes WHERE id = ?", id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/evidence", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("evidence.manage"), async (req, res, next) => {
    try {
        caseForTenant(req.tenant.id, req.params.id);
        const body = (0, http_1.parse)(zod_1.z.object({ matchId: zod_1.z.string().min(3) }), req.body);
        const inCase = (0, db_1.get)("SELECT 1 AS ok FROM case_detections WHERE case_id = ? AND match_id = ?", req.params.id, body.matchId);
        if (!inCase)
            throw (0, errors_1.badRequest)("That detection is not part of this case.");
        const evidence = await (0, evidence_1.captureEvidence)({
            tenantId: req.tenant.id,
            caseId: req.params.id,
            matchId: body.matchId,
            actor: { id: req.user.id, email: req.user.email },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ evidence });
    }
    catch (error) {
        next(error);
    }
});
router.get("/:id/evidence", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("evidence.view"), (req, res, next) => {
    try {
        caseForTenant(req.tenant.id, req.params.id);
        res.json({ evidence: (0, evidence_1.listEvidence)(req.tenant.id, req.params.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/export", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("reports.export"), async (req, res, next) => {
    try {
        caseForTenant(req.tenant.id, req.params.id);
        const bundle = await (0, evidence_1.createCaseArchive)({
            tenantId: req.tenant.id,
            caseId: req.params.id,
            actor: { id: req.user.id, email: req.user.email },
            ip: (0, http_1.clientIp)(req),
        });
        const token = (0, storage_1.signDownload)(bundle.key, req.tenant.id, req.user.id, 900, bundle.filename);
        res.status(201).json({
            ...bundle,
            downloadUrl: `/api/files/download?token=${encodeURIComponent(token)}`,
            expiresInSeconds: 900,
        });
    }
    catch (error) {
        next(error);
    }
});
router.get("/:id/manifest", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("evidence.view"), (req, res, next) => {
    try {
        caseForTenant(req.tenant.id, req.params.id);
        res.json({ manifest: (0, evidence_1.buildCaseManifest)(req.tenant.id, req.params.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/communications", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("cases.manage"), (req, res, next) => {
    try {
        caseForTenant(req.tenant.id, req.params.id);
        const body = (0, http_1.parse)(zod_1.z.object({
            channel: zod_1.z.enum(["email", "form", "post", "phone", "other"]),
            direction: zod_1.z.enum(["inbound", "outbound"]),
            summary: zod_1.z.string().trim().min(2).max(300),
            body: zod_1.z.string().trim().max(5000).optional(),
            occurredAt: zod_1.z.string().datetime().optional(),
            requestId: zod_1.z.string().optional(),
        }), req.body);
        if (body.requestId) {
            const reqRow = (0, db_1.get)("SELECT id FROM requests WHERE id = ? AND case_id = ? AND tenant_id = ?", body.requestId, req.params.id, req.tenant.id);
            if (!reqRow)
                throw (0, errors_1.badRequest)("The request does not belong to this case.");
        }
        const id = (0, crypto_1.newId)("com");
        (0, db_1.run)(`INSERT INTO communications (id, tenant_id, case_id, request_id, channel, direction, summary, body, occurred_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, req.tenant.id, req.params.id, body.requestId ?? null, body.channel, body.direction, body.summary, body.body ?? null, body.occurredAt ?? (0, crypto_1.nowIso)(), req.user.id, (0, crypto_1.nowIso)());
        (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "case.communication.recorded",
            entityType: "case",
            entityId: req.params.id,
            metadata: { communicationId: id, direction: body.direction, channel: body.channel },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ communication: (0, db_1.get)("SELECT * FROM communications WHERE id = ?", id) });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=cases.js.map