"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ownershipEvidenceForRequest = ownershipEvidenceForRequest;
const db_1 = require("../db");
const AUTHORITY_LABELS = {
    copyright_owner: "copyright owner",
    authorized_agent: "authorised agent of the copyright owner",
    trademark_owner: "trademark owner",
    other: "other authority",
};
/** Imported assets keep their original page in the description as "Source: <url>". */
function sourceUrlFrom(description) {
    const match = /Source:\s*(https?:\/\/\S+)/i.exec(description ?? "");
    return match ? match[1] : "";
}
async function ownershipEvidenceForRequest(tenantId, requestId) {
    const row = await (0, db_1.get)(`SELECT a.title, a.sku, a.asset_type, a.collection, a.description, a.rights_notes, a.product_url, a.width, a.height,
            v.original_name, v.checksum_sha256, v.created_at AS first_recorded_at,
            b.brand_name, b.legal_entity, b.country, b.website, b.contact_email,
            t.found_url, t.domain, t.score, sr.image_url, m.id AS match_id
     FROM takedown_requests t
     JOIN matches m ON m.id = t.match_id
     JOIN assets a ON a.id = m.asset_id
     JOIN brands b ON b.id = a.brand_id
     JOIN scan_results sr ON sr.id = m.scan_result_id
     LEFT JOIN asset_versions v ON v.asset_id = a.id AND v.version = 1
     WHERE t.tenant_id = ? AND t.id = ?`, tenantId, requestId);
    if (!row)
        return null;
    const authority = await (0, db_1.get)(`SELECT ca.authority_type, ca.registration_reference, ca.valid_from, ca.valid_until
     FROM claimant_authorizations ca JOIN assets a ON a.brand_id = ca.brand_id
     JOIN matches m ON m.asset_id = a.id JOIN takedown_requests t ON t.match_id = m.id
     WHERE t.id = ? AND ca.tenant_id = ? AND ca.approval_status = 'approved'
     ORDER BY ca.created_at DESC LIMIT 1`, requestId, tenantId);
    const captured = await (0, db_1.get)("SELECT checksum_sha256, captured_at FROM evidence_items WHERE tenant_id = ? AND match_id = ? ORDER BY captured_at DESC LIMIT 1", tenantId, row.match_id);
    const claimant = row.legal_entity ? `${row.legal_entity} (brand: ${row.brand_name})` : row.brand_name;
    const source = (row.product_url || sourceUrlFrom(row.description) || row.website || "").trim();
    const size = row.width && row.height ? `${row.width}x${row.height}px` : "size not recorded";
    const authorityText = authority
        ? `${AUTHORITY_LABELS[authority.authority_type] ?? authority.authority_type}${authority.registration_reference ? `, reference ${authority.registration_reference}` : ""}${authority.valid_from || authority.valid_until ? `, valid ${authority.valid_from ?? "?"} to ${authority.valid_until ?? "open"}` : ""}`
        : "none recorded (no registration reference or authority document is on file for this brand)";
    const workParts = [`"${row.title}"`, row.sku ? `SKU ${row.sku}` : null, row.collection ? `collection ${row.collection}` : null].filter(Boolean);
    const statement = "The claimant states that it owns, or is authorised to act for the owner of, the copyright in the work identified above, " +
        "that the reported page reproduces that work without the owner's permission, and that it believes in good faith that this use is not " +
        "authorised by the copyright owner, its agent, or the law. This statement rests on the records listed here; BrandShield has not " +
        "independently verified copyright ownership or registration.";
    const full = [
        "   COPYRIGHT OWNERSHIP EVIDENCE",
        `   Work claimed:        ${workParts.join(", ")} (${row.asset_type.replace(/_/g, " ")})`,
        `   Claimant:            ${claimant}${row.country ? `, ${row.country}` : ""}${row.website ? `, ${row.website}` : ""}${row.contact_email ? `, contact ${row.contact_email}` : ""}`,
        `   Original published:  ${source || "not recorded"}`,
        `   First recorded:      ${row.first_recorded_at ?? "not recorded"} (${size}${row.original_name ? `, file ${row.original_name}` : ""})`,
        `   Original file hash:  SHA-256 ${row.checksum_sha256 ?? "not recorded"}`,
        `   Authority on file:   ${authorityText}`,
        ...(row.rights_notes ? [`   Rights notes:        ${row.rights_notes}`] : []),
        `   Reported use:        ${row.found_url}${row.image_url ? ` (image ${row.image_url})` : ""}`,
        `   Visual similarity:   ${Math.round(row.score)}% to the original (automated fingerprint comparison; image attached)`,
        ...(captured
            ? [`   Page capture:        taken ${captured.captured_at}, SHA-256 ${captured.checksum_sha256}`]
            : ["   Page capture:        none taken"]),
        `   Statement:           ${statement}`,
    ].join("\n");
    const compact = [
        `Copyright claim for the work ${workParts.join(", ")} owned by ${claimant}.`,
        `First published at ${source || "the claimant's website"}; first recorded in the claimant's register ${row.first_recorded_at ?? "(date not recorded)"}, file SHA-256 ${row.checksum_sha256 ?? "n/a"}.`,
        authority ? `Authority on file: ${authorityText}.` : "",
        `${Math.round(row.score)}% visual match to the original (automated comparison).`,
        "The claimant states it owns or is authorised to act for the copyright owner, and believes in good faith that this use is not authorised by the owner, its agent, or the law.",
    ]
        .filter(Boolean)
        .join(" ");
    return { full, compact };
}
//# sourceMappingURL=ownershipEvidence.js.map