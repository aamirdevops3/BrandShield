"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.takedownFormConfigured = takedownFormConfigured;
exports.submitTakedownForms = submitTakedownForms;
const db_1 = require("../db");
const config_1 = require("../config");
const crypto_1 = require("../lib/crypto");
const audit_1 = require("./audit");
const ownershipEvidence_1 = require("./ownershipEvidence");
function takedownFormConfigured() {
    return config_1.config.takedownFormEnabled && config_1.config.enableOutboundFetch && Boolean(config_1.config.takedownFormId);
}
/** Imported assets keep their original page in the description as "Source: <url>". */
function sourceUrlFrom(description) {
    const match = /Source:\s*(https?:\/\/\S+)/i.exec(description ?? "");
    return match ? match[1] : "";
}
async function setStatus(id, status, error) {
    const now = (0, crypto_1.nowIso)();
    await (0, db_1.run)("UPDATE takedown_requests SET form_status = ?, form_submitted_at = ?, form_error = ?, updated_at = ? WHERE id = ?", status, status === "submitted" ? now : null, error ? error.slice(0, 500) : null, now, id);
}
async function postToForm(row, productUrl, ownershipStatement) {
    const entries = config_1.config.takedownFormEntries;
    const description = [
        `${Math.round(row.score)}% visual match to "${row.asset_title}"${row.sku ? ` (SKU ${row.sku})` : ""}.`,
        `Detected ${row.created_at} by BrandShield. Automated detection; please review.`,
        ownershipStatement,
    ]
        .filter(Boolean)
        .join(" ");
    const body = new URLSearchParams({
        [`entry.${entries.brandName}`]: row.brand_name,
        [`entry.${entries.productUrl}`]: productUrl,
        [`entry.${entries.takedownUrl}`]: row.found_url,
        [`entry.${entries.description}`]: description,
    });
    const response = await fetch(`https://docs.google.com/forms/d/e/${config_1.config.takedownFormId}/formResponse`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 401 || response.status === 403) {
        throw new Error(`Google Form refused the submission (HTTP ${response.status}). In the form's Settings > Responses, turn off "Limit to 1 response" and any sign-in/organisation restriction, and make sure it is accepting responses.`);
    }
    if (response.status !== 200) {
        throw new Error(`Google Form responded with HTTP ${response.status}.`);
    }
}
async function submitTakedownForms(tenantId, requestIds, actor, options = {}) {
    const outcome = { submitted: 0, failed: 0, skipped: 0 };
    const ids = [...new Set(requestIds)];
    if (ids.length === 0 || !takedownFormConfigured())
        return outcome;
    const rows = await (0, db_1.all)(`SELECT t.id, b.brand_name, b.website AS brand_website, a.product_url, a.description AS asset_description, a.title AS asset_title, a.sku,
            t.found_url, t.score, t.created_at, sr.is_mock, t.form_status
     FROM takedown_requests t
     JOIN matches m ON m.id = t.match_id
     JOIN assets a ON a.id = m.asset_id
     JOIN brands b ON b.id = t.brand_id
     JOIN scan_results sr ON sr.id = m.scan_result_id
     WHERE t.tenant_id = ? AND t.id IN (${ids.map(() => "?").join(",")})`, tenantId, ...ids);
    for (const row of rows) {
        if (row.form_status === "submitted" && !options.force)
            continue; // never submit the same request twice
        if (row.is_mock) {
            await setStatus(row.id, "skipped", "Mock detections are not submitted to the form.");
            outcome.skipped += 1;
            continue;
        }
        const productUrl = (row.product_url || sourceUrlFrom(row.asset_description) || row.brand_website || "").trim();
        if (!productUrl) {
            await setStatus(row.id, "skipped", "Add a Product URL to the asset (or a website to the brand), then submit again.");
            outcome.skipped += 1;
            continue;
        }
        try {
            const evidence = await (0, ownershipEvidence_1.ownershipEvidenceForRequest)(tenantId, row.id);
            await postToForm(row, productUrl, evidence?.compact ?? "");
            await setStatus(row.id, "submitted", null);
            outcome.submitted += 1;
        }
        catch (error) {
            await setStatus(row.id, "failed", error instanceof Error ? error.message : "The form could not be submitted.");
            outcome.failed += 1;
        }
    }
    await (0, audit_1.recordAudit)({
        tenantId,
        actor,
        action: "takedown.form.submitted",
        entityType: "takedown_request",
        entityId: ids[0],
        metadata: { ...outcome, requestIds: ids },
    });
    return outcome;
}
//# sourceMappingURL=takedownForm.js.map