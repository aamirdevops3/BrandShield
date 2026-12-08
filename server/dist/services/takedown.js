"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.REVIEW_MIN_SCORE = exports.TAKEDOWN_MIN_SCORE = exports.MATCH_MIN_SCORE = void 0;
exports.routeForMatch = routeForMatch;
exports.createTakedownRequests = createTakedownRequests;
exports.emailTakedownRequests = emailTakedownRequests;
exports.captureEvidenceInBackground = captureEvidenceInBackground;
exports.autoTakedownForScan = autoTakedownForScan;
exports.sendMatchToTakedown = sendMatchToTakedown;
exports.declineTakedown = declineTakedown;
const db_1 = require("../db");
const config_1 = require("../config");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const searchEngines_1 = require("../lib/searchEngines");
const audit_1 = require("./audit");
const evidence_1 = require("./evidence");
const mailer_1 = require("./mailer");
const notifications_1 = require("./notifications");
const storage_1 = require("./storage");
const ownershipEvidence_1 = require("./ownershipEvidence");
const takedownForm_1 = require("./takedownForm");
/** One rule for everything: only detections at or above MATCH_MIN_SCORE (default 100%) are kept at all. */
exports.MATCH_MIN_SCORE = config_1.config.matchMinScore;
/** A detection at the threshold is turned into a takedown request automatically. */
exports.TAKEDOWN_MIN_SCORE = exports.MATCH_MIN_SCORE;
/** Detections at the threshold are kept for human review. Anything lower is not kept at all. */
exports.REVIEW_MIN_SCORE = exports.MATCH_MIN_SCORE;
/**
 * The single routing rule for a scan result:
 *  - at the match threshold, on any platform (social media included) -> takedown request (pending; emailed only when a person presses Send email)
 *  - below the threshold -> dropped
 */
function routeForMatch(score, foundUrl) {
    if ((0, searchEngines_1.isSearchEngine)(foundUrl))
        return "drop"; // a search-engine page is not a store selling the product
    if (score >= exports.TAKEDOWN_MIN_SCORE)
        return "takedown";
    if (score >= exports.REVIEW_MIN_SCORE)
        return "review";
    return "drop";
}
const MATCH_SQL = `SELECT m.id, m.tenant_id, m.review_status, m.score, a.title AS asset_title,
        b.id AS brand_id, b.brand_name, sr.found_url, sr.domain, sr.scan_id
 FROM matches m
 JOIN assets a ON a.id = m.asset_id
 JOIN brands b ON b.id = a.brand_id
 JOIN scan_results sr ON sr.id = m.scan_result_id
 WHERE m.id = ? AND m.tenant_id = ?`;
/**
 * Creates one takedown request per detection and marks the detection confirmed. Nothing is emailed here.
 * "auto" quietly skips detections that cannot be sent; "reviewer" reports why with an error.
 */
async function createTakedownRequests(input) {
    const strict = input.source === "reviewer";
    const result = { requestIds: [], skipped: 0 };
    const timestamp = (0, crypto_1.nowIso)();
    for (const matchId of [...new Set(input.matchIds)]) {
        const match = await (0, db_1.get)(MATCH_SQL, matchId, input.tenantId);
        if (!match) {
            if (strict)
                throw (0, errors_1.notFound)("Detection not found.");
            result.skipped += 1;
            continue;
        }
        if (match.review_status === "false_positive") {
            if (strict)
                throw (0, errors_1.badRequest)("This detection was marked as not infringing. Reopen the review before sending it.");
            result.skipped += 1;
            continue;
        }
        if (await (0, db_1.get)("SELECT 1 FROM takedown_requests WHERE match_id = ?", match.id)) {
            if (strict)
                throw (0, errors_1.conflict)("A takedown request already exists for this detection.");
            result.skipped += 1;
            continue;
        }
        const requestId = (0, crypto_1.newId)("tdr");
        await (0, db_1.tx)(async () => {
            await (0, db_1.run)(`INSERT INTO takedown_requests (id, tenant_id, brand_id, match_id, scan_id, found_url, domain, score, source,
           status, recipient_email, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`, requestId, input.tenantId, match.brand_id, match.id, match.scan_id, match.found_url, match.domain, match.score, input.source, config_1.config.requestEmailTo || null, input.actor.id, timestamp, timestamp);
            await (0, db_1.run)("UPDATE matches SET review_status = 'confirmed', reviewed_by = ?, reviewed_at = ?, review_reason = ?, review_notes = ? WHERE id = ?", input.actor.id, timestamp, input.reason, input.notes ?? null, match.id);
        });
        await (0, audit_1.recordAudit)({
            tenantId: input.tenantId,
            actor: input.actor,
            action: "takedown.request.created",
            entityType: "takedown_request",
            entityId: requestId,
            metadata: { matchId: match.id, score: match.score, source: input.source, reason: input.reason },
            ip: input.ip ?? null,
        });
        result.requestIds.push(requestId);
    }
    return result;
}
const MAX_ATTACHMENTS = 25;
const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;
function extensionOf(key) {
    const match = /\.([a-z0-9]{2,5})$/i.exec(key);
    return match ? match[1].toLowerCase() : "jpg";
}
function mimeFor(extension) {
    if (extension === "jpg" || extension === "jpeg")
        return "image/jpeg";
    return `image/${extension}`;
}
/**
 * Emails the given takedown requests to the owner's private mailbox (REQUEST_EMAIL_TO) in ONE message and records
 * the outcome on each request. Each request is also submitted to the takedown Google Form (services/takedownForm.ts).
 * Never throws; a delivery failure is stored on the request so it can be retried.
 */
async function emailTakedownRequests(tenantId, requestIds, actor) {
    const to = config_1.config.requestEmailTo;
    const ids = [...new Set(requestIds)];
    if (ids.length === 0)
        return { sent: 0, failed: 0, to };
    const rows = await (0, db_1.all)(`SELECT t.id, t.match_id, b.brand_name, a.title AS asset_title, t.found_url, t.domain, t.score, t.source, t.scan_id,
            t.created_at, sr.image_url, sr.image_object_key, sr.is_mock
     FROM takedown_requests t
     JOIN matches m ON m.id = t.match_id
     JOIN assets a ON a.id = m.asset_id
     JOIN brands b ON b.id = t.brand_id
     JOIN scan_results sr ON sr.id = m.scan_result_id
     WHERE t.tenant_id = ? AND t.id IN (${ids.map(() => "?").join(",")})
     ORDER BY t.score DESC`, tenantId, ...ids);
    if (rows.length === 0)
        return { sent: 0, failed: 0, to };
    const markFailed = async (message) => {
        const now = (0, crypto_1.nowIso)();
        for (const row of rows) {
            await (0, db_1.run)("UPDATE takedown_requests SET status = 'email_failed', email_error = ?, recipient_email = ?, updated_at = ? WHERE id = ?", message.slice(0, 500), to || null, now, row.id);
        }
        await (0, audit_1.recordAudit)({
            tenantId,
            actor,
            action: "takedown.email.failed",
            entityType: "takedown_request",
            entityId: rows[0].id,
            metadata: { count: rows.length, error: message.slice(0, 300) },
        });
        return { sent: 0, failed: rows.length, to, error: message };
    };
    if (!(0, mailer_1.mailerConfigured)())
        return markFailed((0, mailer_1.mailerSetupHint)());
    const attachments = [];
    let attachedBytes = 0;
    const blocks = [];
    for (const [index, row] of rows.entries()) {
        const lines = [
            `${index + 1}. ${row.brand_name} — ${row.asset_title}`,
            `   Similarity:    ${Math.round(row.score)}%`,
            `   Reported page: ${row.found_url}`,
            `   Domain:        ${row.domain}`,
        ];
        if (row.image_url)
            lines.push(`   Found image:   ${row.image_url}`);
        lines.push(`   Detected:      ${row.created_at}${row.source === "reviewer" ? "  (sent by a reviewer)" : `  (automatic, ${exports.TAKEDOWN_MIN_SCORE}% match)`}`);
        if (row.is_mock)
            lines.push("   NOTE: this is a MOCK/demo detection, not a real internet find.");
        lines.push(`   Open in app:   ${config_1.config.appOrigin}/requests/${row.id}`);
        if (row.image_object_key &&
            attachments.length < MAX_ATTACHMENTS &&
            (await (0, storage_1.fileExists)(row.image_object_key))) {
            try {
                const buffer = await (0, storage_1.readFile)(row.image_object_key);
                if (attachedBytes + buffer.length <= MAX_ATTACHMENT_BYTES) {
                    const extension = extensionOf(row.image_object_key);
                    attachments.push({
                        filename: `${String(index + 1).padStart(2, "0")}-found-image.${extension}`,
                        content: buffer,
                        contentType: mimeFor(extension),
                    });
                    attachedBytes += buffer.length;
                    lines.push(`   Attached:      ${String(index + 1).padStart(2, "0")}-found-image.${extension}`);
                }
            }
            catch {
                // The image is a convenience; the URL above is the record.
            }
        }
        const evidence = await (0, ownershipEvidence_1.ownershipEvidenceForRequest)(tenantId, row.id);
        if (evidence)
            lines.push("", evidence.full);
        blocks.push(lines.join("\n"));
    }
    const text = [
        `BrandShield — ${rows.length} takedown request${rows.length === 1 ? "" : "s"}`,
        "",
        "These are detections found by automated image matching. They are leads, not legal conclusions.",
        "Each request is also submitted to the takedown Google Form. Nothing is sent to any other platform.",
        "",
        blocks.join("\n\n"),
    ].join("\n");
    try {
        const sent = await (0, mailer_1.sendToConfiguredRecipient)({
            subject: `BrandShield: ${rows.length} takedown request${rows.length === 1 ? "" : "s"} (${rows[0].brand_name})`,
            text,
            attachments,
        });
        const now = (0, crypto_1.nowIso)();
        for (const row of rows) {
            await (0, db_1.run)("UPDATE takedown_requests SET status = 'emailed', emailed_at = ?, email_message_id = ?, email_error = NULL, recipient_email = ?, updated_at = ? WHERE id = ?", now, sent.messageId, sent.to, now, row.id);
        }
        await (0, audit_1.recordAudit)({
            tenantId,
            actor,
            action: "takedown.email.sent",
            entityType: "takedown_request",
            entityId: rows[0].id,
            metadata: { count: rows.length, requestIds: rows.map((row) => row.id), attachments: attachments.length },
        });
        return { sent: rows.length, failed: 0, to: sent.to };
    }
    catch (error) {
        return markFailed(error instanceof Error ? error.message : "The email could not be sent.");
    }
}
/** Best-effort evidence snapshots after the email has gone out; never delays or fails the email. */
async function captureEvidenceInBackground(tenantId, requestIds, actor) {
    const rows = await (0, db_1.all)(`SELECT t.match_id, sr.is_mock FROM takedown_requests t
     JOIN matches m ON m.id = t.match_id JOIN scan_results sr ON sr.id = m.scan_result_id
     WHERE t.tenant_id = ? AND t.id IN (${requestIds.map(() => "?").join(",")})`, tenantId, ...requestIds);
    for (const row of rows) {
        if (row.is_mock)
            continue;
        try {
            await Promise.race([
                (0, evidence_1.captureEvidence)({ tenantId, matchId: row.match_id, actor }),
                new Promise((_, reject) => setTimeout(() => reject(new Error("evidence capture timed out")), 20_000)),
            ]);
        }
        catch {
            // Evidence is optional supporting material.
        }
    }
}
/**
 * Called after a scan completes: turns every new threshold-level detection from that scan into a takedown
 * request (status "pending"). Nothing is emailed here: a person must press Send email on the request.
 */
async function autoTakedownForScan(input) {
    const candidates = await (0, db_1.all)(`SELECT m.id, sr.found_url FROM matches m
     JOIN scan_results sr ON sr.id = m.scan_result_id
     WHERE sr.scan_id = ? AND m.tenant_id = ? AND m.score >= ? AND m.review_status = 'pending' AND sr.is_mock = 0
       AND NOT EXISTS (SELECT 1 FROM takedown_requests t WHERE t.match_id = m.id)
     ORDER BY m.score DESC`, input.scanId, input.tenantId, exports.TAKEDOWN_MIN_SCORE);
    if (candidates.length === 0)
        return { created: 0, requestIds: [] };
    const created = await createTakedownRequests({
        tenantId: input.tenantId,
        actor: input.actor,
        matchIds: candidates.map((row) => row.id),
        source: "auto",
        reason: `Automatic: similarity ${exports.TAKEDOWN_MIN_SCORE}% or higher`,
    });
    if (created.requestIds.length === 0)
        return { created: 0, requestIds: [] };
    await (0, notifications_1.notifyRoles)(input.tenantId, {
        type: "takedown.created",
        title: `${created.requestIds.length} takedown request${created.requestIds.length === 1 ? "" : "s"} created`,
        body: "Open Takedown requests and press Send email to send them.",
        link: "/requests",
    }, { roles: ["owner", "manager"], excludeUserId: input.actor.id });
    // Evidence capture only; the email is sent manually from the request page.
    void captureEvidenceInBackground(input.tenantId, created.requestIds, input.actor).catch((error) => {
        console.error("Automatic evidence capture failed", error);
    });
    // The Google Form is submitted automatically for every new request.
    void (0, takedownForm_1.submitTakedownForms)(input.tenantId, created.requestIds, input.actor).catch((error) => {
        console.error("Automatic takedown form submission failed", error);
    });
    return { created: created.requestIds.length, requestIds: created.requestIds };
}
/** The reviewer's explicit "send to takedown" decision for one detection: creates the request (not emailed yet). */
async function sendMatchToTakedown(input) {
    const created = await createTakedownRequests({ ...input, matchIds: [input.matchId], source: "reviewer" });
    const requestId = created.requestIds[0];
    void captureEvidenceInBackground(input.tenantId, [requestId], input.actor).catch(() => undefined);
    void (0, takedownForm_1.submitTakedownForms)(input.tenantId, [requestId], input.actor).catch((error) => {
        console.error("Takedown form submission failed", error);
    });
    return { requestId };
}
/** Records the "do not send to takedown" decision. */
async function declineTakedown(input) {
    const match = await (0, db_1.get)("SELECT id, review_status, score FROM matches WHERE id = ? AND tenant_id = ?", input.matchId, input.tenantId);
    if (!match)
        throw (0, errors_1.notFound)("Detection not found.");
    if (await (0, db_1.get)("SELECT 1 FROM takedown_requests WHERE match_id = ?", match.id)) {
        throw (0, errors_1.conflict)("A takedown request was already created for this detection.");
    }
    await (0, db_1.run)("UPDATE matches SET review_status = 'false_positive', reviewed_by = ?, reviewed_at = ?, review_reason = ?, review_notes = ? WHERE id = ?", input.actor.id, (0, crypto_1.nowIso)(), input.reason, input.notes ?? null, match.id);
    await (0, audit_1.recordAudit)({
        tenantId: input.tenantId,
        actor: input.actor,
        action: "match.takedown_declined",
        entityType: "match",
        entityId: match.id,
        metadata: { before: match.review_status, score: match.score, reason: input.reason },
        ip: input.ip ?? null,
    });
}
//# sourceMappingURL=takedown.js.map