"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const auth_1 = require("../middleware/auth");
const audit_1 = require("../services/audit");
const http_1 = require("../middleware/http");
const pdf_1 = require("../services/pdf");
const storage_1 = require("../services/storage");
const router = (0, express_1.Router)();
function dateRange(query) {
    const to = typeof query.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(query.to) ? `${query.to}T23:59:59.999Z` : (0, crypto_1.nowIso)();
    const defaultFrom = new Date();
    defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 30);
    const from = typeof query.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(query.from)
        ? `${query.from}T00:00:00.000Z`
        : defaultFrom.toISOString();
    return { from, to };
}
async function buildOverview(tenantId, from, to, brandId) {
    const args = brandId ? [tenantId, brandId] : [tenantId];
    const assets = (await (0, db_1.get)(`SELECT COUNT(*) AS count FROM assets a ${brandId ? "WHERE a.tenant_id = ? AND a.brand_id = ?" : "WHERE a.tenant_id = ?"}`, ...args))?.count ?? 0;
    const scans = await (0, db_1.get)(`SELECT COUNT(*) AS count, SUM(CASE WHEN provider_is_mock = 0 THEN 1 ELSE 0 END) AS real
     FROM scans s WHERE s.tenant_id = ? AND s.created_at BETWEEN ? AND ? ${brandId ? "AND s.brand_id = ?" : ""}`, tenantId, from, to, ...(brandId ? [brandId] : []));
    const matches = await (0, db_1.get)(`SELECT COUNT(*) AS total,
       SUM(CASE WHEN m.priority = 'high' THEN 1 ELSE 0 END) AS high,
       SUM(CASE WHEN m.review_status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
       SUM(CASE WHEN m.review_status = 'false_positive' THEN 1 ELSE 0 END) AS false_positive,
       SUM(CASE WHEN m.review_status = 'pending' THEN 1 ELSE 0 END) AS pending,
       AVG(CASE WHEN m.reviewed_at IS NOT NULL THEN EXTRACT(EPOCH FROM (m.reviewed_at::timestamptz - m.created_at::timestamptz)) / 60 END) AS avg_review_minutes
     FROM matches m JOIN assets a ON a.id = m.asset_id
     WHERE m.tenant_id = ? AND m.created_at BETWEEN ? AND ? ${brandId ? "AND a.brand_id = ?" : ""}`, tenantId, from, to, ...(brandId ? [brandId] : []));
    const requests = await (0, db_1.get)(`SELECT COUNT(*) AS total,
       SUM(CASE WHEN status = 'emailed' THEN 1 ELSE 0 END) AS emailed,
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'email_failed' THEN 1 ELSE 0 END) AS failed
     FROM takedown_requests
     WHERE tenant_id = ? AND created_at BETWEEN ? AND ? ${brandId ? "AND brand_id = ?" : ""}`, tenantId, from, to, ...(brandId ? [brandId] : []));
    const evidence = await (0, db_1.get)(`SELECT COUNT(*) AS count FROM evidence_items e
     JOIN matches m ON m.id = e.match_id JOIN assets a ON a.id = m.asset_id
     WHERE e.tenant_id = ? ${brandId ? "AND a.brand_id = ?" : ""}`, ...args);
    const seriesRaw = await (0, db_1.all)(`SELECT substr(m.created_at, 1, 10) AS day,
       COUNT(*) AS detections,
       SUM(CASE WHEN m.review_status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed
     FROM matches m JOIN assets a ON a.id = m.asset_id
     WHERE m.tenant_id = ? AND m.created_at BETWEEN ? AND ? ${brandId ? "AND a.brand_id = ?" : ""}
     GROUP BY day ORDER BY day`, tenantId, from, to, ...(brandId ? [brandId] : []));
    const seriesMap = new Map(seriesRaw.map((row) => [row.day, row]));
    const series = [];
    const cursor = new Date(`${from.slice(0, 10)}T00:00:00.000Z`);
    const end = new Date(`${to.slice(0, 10)}T00:00:00.000Z`);
    for (let index = 0; index < 366 && cursor <= end; index += 1) {
        const day = cursor.toISOString().slice(0, 10);
        const row = seriesMap.get(day);
        series.push({ day, detections: row?.detections ?? 0, confirmed: row?.confirmed ?? 0 });
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    const requestsByStatus = await (0, db_1.all)(`SELECT status, COUNT(*) AS count FROM takedown_requests
     WHERE tenant_id = ? ${brandId ? "AND brand_id = ?" : ""} GROUP BY status ORDER BY count DESC`, ...args);
    const topDomains = await (0, db_1.all)(`SELECT sr.domain, COUNT(*) AS count, AVG(m.score) AS avg_score
     FROM matches m
     JOIN scan_results sr ON sr.id = m.scan_result_id
     JOIN assets a ON a.id = m.asset_id
     WHERE m.tenant_id = ? AND m.created_at BETWEEN ? AND ? ${brandId ? "AND a.brand_id = ?" : ""}
     GROUP BY sr.domain ORDER BY count DESC LIMIT 8`, tenantId, from, to, ...(brandId ? [brandId] : []));
    const assetCategories = await (0, db_1.all)(`SELECT asset_type, COUNT(*) AS count FROM assets WHERE tenant_id = ? ${brandId ? "AND brand_id = ?" : ""}
     GROUP BY asset_type ORDER BY count DESC`, ...args);
    const scanCoverage = await (0, db_1.all)(`SELECT provider, provider_is_mock, COUNT(*) AS count FROM scans
     WHERE tenant_id = ? AND created_at BETWEEN ? AND ? ${brandId ? "AND brand_id = ?" : ""}
     GROUP BY provider, provider_is_mock`, tenantId, from, to, ...(brandId ? [brandId] : []));
    const reviewFunnel = await (0, db_1.all)(`SELECT m.review_status, COUNT(*) AS count FROM matches m JOIN assets a ON a.id = m.asset_id
     WHERE m.tenant_id = ? AND m.created_at BETWEEN ? AND ? ${brandId ? "AND a.brand_id = ?" : ""}
     GROUP BY m.review_status`, tenantId, from, to, ...(brandId ? [brandId] : []));
    return {
        range: { from, to },
        kpis: {
            assetsProtected: assets,
            scansCompleted: scans?.count ?? 0,
            scansNonMock: scans?.real ?? 0,
            candidateMatches: matches?.total ?? 0,
            highPriorityMatches: matches?.high ?? 0,
            confirmedForInvestigation: matches?.confirmed ?? 0,
            falsePositives: matches?.false_positive ?? 0,
            pendingReview: matches?.pending ?? 0,
            takedownRequests: requests?.total ?? 0,
            takedownEmailed: requests?.emailed ?? 0,
            takedownPending: requests?.pending ?? 0,
            takedownFailed: requests?.failed ?? 0,
            evidenceItems: evidence?.count ?? 0,
            avgReviewMinutes: matches?.avg_review_minutes ? Math.round(Number(matches.avg_review_minutes)) : null,
        },
        series,
        requestsByStatus,
        topDomains,
        assetCategories,
        scanCoverage,
        reviewFunnel,
        definitions: {
            candidateMatch: "A discovered item with a perceptual similarity score. It is a lead for human review, not proof of infringement.",
            confirmedForInvestigation: "A human reviewer marked the candidate as confirmed for investigation. It is still not a legal finding.",
            delisting: "Removal of a URL from a search engine's results. It does not remove the source page or shut down a website.",
            scanCoverage: "Only the sources and methods actually used are reported. Live crawl coverage is limited to supplied seed URLs; search coverage is controlled by the provider; mock results are simulated and labelled.",
        },
    };
}
router.get("/overview", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("reports.view"), async (req, res) => {
    const { from, to } = dateRange(req.query);
    const brandId = req.query.brandId;
    res.json(await buildOverview(req.tenant.id, from, to, brandId));
});
function csvCell(value) {
    if (value === null || value === undefined)
        return "";
    let text = String(value);
    // Prevent spreadsheet formula injection in exported cells.
    if (/^[\s]*[=+\-@]/.test(text))
        text = `'${text}`;
    if (/[",\n\r]/.test(text))
        return `"${text.replace(/"/g, '""')}"`;
    return text;
}
router.get("/export.csv", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("reports.export"), async (req, res, next) => {
    try {
        const type = req.query.type ?? "requests";
        let filename = "brandshield-report.csv";
        let header = [];
        let rows = [];
        if (type === "matches") {
            filename = "brandshield-detections.csv";
            header = [
                "match_id",
                "score",
                "priority",
                "review_status",
                "review_reason",
                "asset_title",
                "brand",
                "found_url",
                "domain",
                "page_title",
                "is_mock",
                "model_version",
                "discovered_at",
                "reviewed_at",
            ];
            rows = (await (0, db_1.all)(`SELECT m.id, m.score, m.priority, m.review_status, m.review_reason, a.title AS asset_title,
                b.brand_name, sr.found_url, sr.domain, sr.page_title, sr.is_mock, m.model_version,
                sr.discovered_at, m.reviewed_at
         FROM matches m JOIN assets a ON a.id = m.asset_id JOIN brands b ON b.id = a.brand_id
         JOIN scan_results sr ON sr.id = m.scan_result_id
         WHERE m.tenant_id = ? ORDER BY m.created_at DESC`, req.tenant.id)).map((row) => header.map((key) => row[key === "brand" ? "brand_name" : key]));
        }
        else {
            filename = "brandshield-takedown-requests.csv";
            header = [
                "id",
                "brand",
                "asset",
                "found_url",
                "domain",
                "score",
                "source",
                "status",
                "recipient_email",
                "emailed_at",
                "email_error",
                "created_at",
            ];
            rows = (await (0, db_1.all)(`SELECT t.id, b.brand_name AS brand, a.title AS asset, t.found_url, t.domain, t.score, t.source, t.status,
                t.recipient_email, t.emailed_at, t.email_error, t.created_at
         FROM takedown_requests t
         JOIN matches m ON m.id = t.match_id JOIN assets a ON a.id = m.asset_id
         JOIN brands b ON b.id = t.brand_id
         WHERE t.tenant_id = ? ORDER BY t.created_at DESC`, req.tenant.id)).map((row) => header.map((key) => row[key]));
        }
        const csv = [header.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))].join("\r\n");
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "report.export.csv",
            entityType: "report",
            entityId: type,
            metadata: { rows: rows.length, type },
            ip: (0, http_1.clientIp)(req),
        });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        res.send(`\uFEFF${csv}`);
    }
    catch (error) {
        next(error);
    }
});
router.get("/export.pdf", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("reports.export"), async (req, res, next) => {
    try {
        const { from, to } = dateRange(req.query);
        const brandId = req.query.brandId;
        const overview = await buildOverview(req.tenant.id, from, to, brandId);
        const buffer = await (0, pdf_1.reportPdf)({
            title: "Brand protection report",
            subtitle: `${req.tenant.name} · ${from.slice(0, 10)} to ${to.slice(0, 10)}${brandId ? " · filtered by brand" : ""}`,
            kpis: [
                { label: "Protected assets", value: String(overview.kpis.assetsProtected) },
                { label: "Candidate matches", value: String(overview.kpis.candidateMatches) },
                { label: "Confirmed for investigation", value: String(overview.kpis.confirmedForInvestigation) },
                { label: "Takedown requests", value: String(overview.kpis.takedownRequests) },
                { label: "Emailed to owner", value: String(overview.kpis.takedownEmailed) },
                { label: "Evidence items", value: String(overview.kpis.evidenceItems) },
                {
                    label: "Average review time",
                    value: overview.kpis.avgReviewMinutes === null ? "n/a" : `${overview.kpis.avgReviewMinutes} min`,
                },
            ],
            sections: [
                {
                    heading: "Takedown requests by status",
                    rows: overview.requestsByStatus.map((row) => ({ label: row.status, value: row.count })),
                },
                {
                    heading: "Source domains (top)",
                    rows: overview.topDomains.map((row) => ({
                        label: `${row.domain} (${row.count} matches, avg score ${Math.round(row.avg_score)})`,
                        value: "",
                    })),
                },
                {
                    heading: "Review outcomes",
                    rows: overview.reviewFunnel.map((row) => ({ label: row.review_status, value: row.count })),
                },
                {
                    heading: "Scan coverage",
                    rows: overview.scanCoverage.map((row) => ({
                        label: `${row.provider}${row.provider_is_mock ? " (MOCK — simulated, no real search)" : " (manual URL)"}`,
                        value: row.count,
                    })),
                },
            ],
        });
        const key = `tenants/${req.tenant.id}/reports/report-${Date.now()}.pdf`;
        await (0, storage_1.saveBuffer)(key, buffer);
        const token = (0, storage_1.signDownload)(key, req.tenant.id, req.user.id, 600, "brandshield-report.pdf");
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "report.export.pdf",
            entityType: "report",
            metadata: { from, to, brandId: brandId ?? null },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ url: `/api/files/download?token=${encodeURIComponent(token)}`, expiresInSeconds: 600 });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=reports.js.map