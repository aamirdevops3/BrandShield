"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.captureEvidence = captureEvidence;
exports.listEvidence = listEvidence;
exports.getEvidence = getEvidence;
exports.evidencePageHtml = evidencePageHtml;
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const storage_1 = require("./storage");
const safeFetch_1 = require("./safeFetch");
const images_1 = require("./images");
const audit_1 = require("./audit");
const usage_1 = require("./usage");
async function loadMatch(tenantId, matchId) {
    const row = await (0, db_1.get)(`SELECT m.id AS match_id, m.tenant_id AS match_tenant_id, m.review_status, m.score, m.asset_id,
            a.title AS asset_title, sr.id AS scan_result_id, sr.found_url, sr.domain, sr.page_title,
            sr.image_url, sr.image_object_key, sr.is_mock, sr.scan_id,
            b.id AS brand_id, b.brand_name
     FROM matches m
     JOIN assets a ON a.id = m.asset_id
     JOIN scan_results sr ON sr.id = m.scan_result_id
     JOIN brands b ON b.id = a.brand_id
     WHERE m.id = ? AND m.tenant_id = ?`, matchId, tenantId);
    if (!row)
        throw (0, errors_1.notFound)("Detection not found.");
    return row;
}
async function captureEvidence(input) {
    const existing = await (0, db_1.get)("SELECT * FROM evidence_items WHERE tenant_id = ? AND match_id = ?", input.tenantId, input.matchId);
    if (existing)
        return existing;
    const match = await loadMatch(input.tenantId, input.matchId);
    const evidenceId = (0, crypto_1.newId)("evd");
    const baseKey = `tenants/${input.tenantId}/evidence/${input.matchId}/${evidenceId}`;
    const capturedAt = (0, crypto_1.nowIso)();
    let objectKey = `${baseKey}.html`;
    let attachmentKey = null;
    let attachmentChecksum = null;
    let httpStatus = null;
    let method;
    let metadata;
    let limitations;
    let checksum;
    let snapshotHtml;
    if (match.is_mock) {
        let imageDataUri = "";
        if (match.image_object_key && (await (0, storage_1.fileExists)(match.image_object_key))) {
            const imageBuffer = await (0, storage_1.readFile)(match.image_object_key);
            attachmentKey = `${baseKey}-attachment.jpg`;
            await (0, usage_1.assertStorage)(input.tenantId, imageBuffer.length);
            await (0, storage_1.saveBuffer)(attachmentKey, imageBuffer);
            attachmentChecksum = (0, crypto_1.sha256)(imageBuffer);
            imageDataUri = `data:image/jpeg;base64,${imageBuffer.toString("base64")}`;
        }
        snapshotHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>MOCK EVIDENCE — ${(0, crypto_1.escapeHtml)(match.page_title ?? match.found_url)}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f4f1ea;color:#101c2c}header{background:#7c2d12;color:#fff;padding:16px 24px;font-weight:600}main{max-width:900px;margin:32px auto;background:#fff;padding:28px;border-radius:12px}img{max-width:100%;border:1px solid #ddd;border-radius:8px}.note{background:#fff7ed;border:1px solid #fdba74;padding:14px;border-radius:8px;margin-bottom:20px}code{background:#f1f5f9;padding:2px 5px;border-radius:4px}</style>
</head><body>
<header>MOCK EVIDENCE SNAPSHOT — NOT A REAL INTERNET CAPTURE</header>
<main>
  <div class="note"><strong>Simulated evidence.</strong> This page was generated locally from the mock discovery provider. It does not reproduce a real website and must never be represented as a real capture.</div>
  <h1>${(0, crypto_1.escapeHtml)(match.page_title ?? "Untitled mock page")}</h1>
  <p><strong>Reported page:</strong> <code>${(0, crypto_1.escapeHtml)(match.found_url)}</code></p>
  <p><strong>Found image reference:</strong> <code>${(0, crypto_1.escapeHtml)(match.image_url ?? "(mock object)")}</code></p>
  ${imageDataUri ? `<img src="${imageDataUri}" alt="Simulated repost of the protected asset">` : "<p>No image attachment was available.</p>"}
  <p><strong>Captured:</strong> ${(0, crypto_1.escapeHtml)(capturedAt)}</p>
  <p><strong>Related protected asset:</strong> ${(0, crypto_1.escapeHtml)(match.asset_title)}</p>
</main>
</body></html>`;
        method = "mock_snapshot";
        metadata = {
            provider: "mock",
            isMock: true,
            note: "Simulated page generated locally; not a real web capture.",
            mockPageTitle: match.page_title,
            attachmentSha256: attachmentChecksum,
        };
        limitations =
            "MOCK: simulated snapshot, not a real internet capture. Suitable only for testing the workflow.";
        await (0, storage_1.saveBuffer)(objectKey, Buffer.from(snapshotHtml, "utf8"));
        checksum = (0, crypto_1.sha256)(snapshotHtml);
        await (0, usage_1.assertStorage)(input.tenantId, Buffer.byteLength(snapshotHtml));
    }
    else {
        const page = await (0, safeFetch_1.fetchPublic)(match.found_url, {
            maxBytes: 3 * 1024 * 1024,
            accept: "text/html,application/xhtml+xml",
        });
        httpStatus = page.status;
        snapshotHtml = page.buffer.toString("utf8");
        await (0, usage_1.assertStorage)(input.tenantId, page.buffer.length);
        await (0, storage_1.saveBuffer)(objectKey, page.buffer);
        checksum = (0, crypto_1.sha256)(page.buffer);
        method = "http_fetch";
        metadata = {
            contentType: page.contentType,
            finalUrl: page.finalUrl,
            truncated: page.truncated,
            pageTitle: match.page_title,
            provider: "manual",
        };
        limitations =
            "Server-side snapshot of the public HTTP response at capture time. No browser rendering/screenshot was taken; dynamic or JavaScript-rendered content may be incomplete, and the page may change later. The SHA-256 hash allows later integrity checks of this snapshot.";
        if (match.image_url) {
            try {
                const image = await (0, safeFetch_1.fetchPublic)(match.image_url, {
                    maxBytes: 12 * 1024 * 1024,
                    accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
                });
                const inspected = await (0, images_1.inspectImage)(image.buffer);
                const extension = inspected.format === "jpeg" ? "jpg" : inspected.format;
                attachmentKey = `${baseKey}-attachment.${extension}`;
                await (0, usage_1.assertStorage)(input.tenantId, image.buffer.length);
                await (0, storage_1.saveBuffer)(attachmentKey, image.buffer);
                attachmentChecksum = (0, crypto_1.sha256)(image.buffer);
                metadata.imageContentType = image.contentType;
                metadata.imageBytes = image.buffer.length;
            }
            catch (error) {
                metadata.imageCaptureError = error instanceof Error ? error.message : "Image capture failed.";
            }
        }
    }
    const evidenceIdFinal = evidenceId;
    await (0, db_1.tx)(async () => {
        await (0, db_1.run)(`INSERT INTO evidence_items (id, tenant_id, match_id, type, object_key, attachment_key,
         checksum_sha256, attachment_checksum, captured_at, source_url, image_url, http_status,
         capture_method, metadata_json, limitations, created_by, created_at)
       VALUES (?, ?, ?, 'page_snapshot', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, evidenceIdFinal, input.tenantId, input.matchId, objectKey, attachmentKey, checksum, attachmentChecksum, capturedAt, match.found_url, match.image_url, httpStatus, method, JSON.stringify(metadata), limitations, input.actor.id, capturedAt);
    });
    await (0, audit_1.recordAudit)({
        tenantId: input.tenantId,
        actor: input.actor,
        action: match.is_mock ? "evidence.capture.mock" : "evidence.capture.http",
        entityType: "evidence_item",
        entityId: evidenceId,
        metadata: { matchId: input.matchId, sourceUrl: match.found_url, sha256: checksum, method },
        ip: input.ip ?? null,
    });
    return await (0, db_1.get)("SELECT * FROM evidence_items WHERE id = ?", evidenceId);
}
async function listEvidence(tenantId, matchId) {
    return await (0, db_1.all)("SELECT * FROM evidence_items WHERE tenant_id = ? AND match_id = ? ORDER BY captured_at DESC", tenantId, matchId);
}
async function getEvidence(tenantId, id) {
    const row = await (0, db_1.get)("SELECT * FROM evidence_items WHERE tenant_id = ? AND id = ?", tenantId, id);
    if (!row)
        throw (0, errors_1.notFound)("Evidence item not found.");
    return row;
}
async function evidencePageHtml(row) {
    try {
        return (await (0, storage_1.readFile)(row.object_key)).toString("utf8");
    }
    catch {
        throw new errors_1.AppError(404, "not_found", "Evidence snapshot file is missing from storage.");
    }
}
//# sourceMappingURL=evidence.js.map