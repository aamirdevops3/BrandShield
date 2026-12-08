"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const zod_1 = require("zod");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const http_1 = require("../middleware/http");
const auth_1 = require("../middleware/auth");
const usage_1 = require("../services/usage");
const audit_1 = require("../services/audit");
const images_1 = require("../services/images");
const storage_1 = require("../services/storage");
const shopifyImport_1 = require("../services/shopifyImport");
const router = (0, express_1.Router)();
const upload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage(), limits: { fileSize: images_1.MAX_IMAGE_BYTES } });
const csvUpload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const ASSET_TYPES = [
    "product_photo",
    "campaign_image",
    "logo",
    "artwork",
    "textile_print",
    "design_drawing",
    "product_description",
    "other",
];
const metaSchema = zod_1.z.object({
    brandId: zod_1.z.string().min(3),
    title: zod_1.z.string().trim().min(1).max(160),
    assetType: zod_1.z.enum(ASSET_TYPES),
    sku: zod_1.z.string().trim().max(80).optional(),
    productUrl: zod_1.z.string().trim().url().max(2000).optional(),
    collection: zod_1.z.string().trim().max(120).optional(),
    season: zod_1.z.string().trim().max(80).optional(),
    description: zod_1.z.string().trim().max(2000).optional(),
    rightsNotes: zod_1.z.string().trim().max(2000).optional(),
});
async function assetRow(tenantId, assetId) {
    const row = await (0, db_1.get)(`SELECT a.*, b.brand_name, v.object_key, v.thumb_key, v.mime, v.size_bytes, v.original_name,
            v.checksum_sha256, v.version AS current_version_number
     FROM assets a JOIN brands b ON b.id = a.brand_id
     JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
     WHERE a.id = ? AND a.tenant_id = ?`, assetId, tenantId);
    if (!row)
        throw (0, errors_1.notFound)("Asset not found.");
    return row;
}
router.get("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.view"), async (req, res) => {
    const filters = ["a.tenant_id = ?"];
    const params = [req.tenant.id];
    const brandId = req.query.brandId;
    const assetType = req.query.type;
    const collection = req.query.collection;
    const status = req.query.status;
    const search = req.query.q?.trim();
    if (brandId) {
        filters.push("a.brand_id = ?");
        params.push(brandId);
    }
    if (assetType) {
        filters.push("a.asset_type = ?");
        params.push(assetType);
    }
    if (collection) {
        filters.push("a.collection = ?");
        params.push(collection);
    }
    if (status) {
        filters.push("a.status = ?");
        params.push(status);
    }
    if (search) {
        filters.push("(a.title ILIKE ? OR a.sku ILIKE ? OR a.collection ILIKE ?)");
        const like = `%${search}%`;
        params.push(like, like, like);
    }
    // `compact=1` returns every matching asset (no 200-row cap) with only the lightweight columns,
    // for pickers such as the scan form's "Assets to compare".
    if (req.query.compact === "1") {
        const rows = await (0, db_1.all)(`SELECT a.id, a.brand_id, a.title, a.sku, a.collection, a.asset_type, a.status
       FROM assets a
       WHERE ${filters.join(" AND ")}
       ORDER BY a.created_at DESC`, ...params);
        res.json({ assets: rows, collections: [] });
        return;
    }
    // Paging: `limit` (1-200) and `offset`. Without `limit` the legacy cap of 200 applies.
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit ?? ""), 10) || 200));
    const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? ""), 10) || 0);
    const total = (await (0, db_1.get)(`SELECT COUNT(*) AS count FROM assets a WHERE ${filters.join(" AND ")}`, ...params))?.count ?? 0;
    const assets = await (0, db_1.all)(`SELECT a.*, b.brand_name, v.thumb_key, v.size_bytes, v.mime, v.checksum_sha256,
       (SELECT COUNT(*) FROM matches m WHERE m.asset_id = a.id AND m.review_status = 'confirmed') AS confirmed_matches,
       (SELECT COUNT(*) FROM matches m WHERE m.asset_id = a.id) AS total_matches
     FROM assets a JOIN brands b ON b.id = a.brand_id
     JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
     WHERE ${filters.join(" AND ")}
     ORDER BY a.created_at DESC, a.id LIMIT ? OFFSET ?`, ...params, limit, offset);
    const collections = (await (0, db_1.all)("SELECT DISTINCT collection FROM assets WHERE tenant_id = ? AND collection IS NOT NULL ORDER BY collection", req.tenant.id)).map((row) => row.collection);
    res.json({ assets, collections, total, limit, offset });
});
router.post("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.manage"), upload.single("file"), async (req, res, next) => {
    try {
        if (!req.file)
            throw (0, errors_1.badRequest)("Choose an image to upload.");
        const body = (0, http_1.parse)(metaSchema, {
            brandId: req.body.brandId,
            title: req.body.title,
            assetType: req.body.assetType,
            sku: req.body.sku || undefined,
            productUrl: req.body.productUrl || undefined,
            collection: req.body.collection || undefined,
            season: req.body.season || undefined,
            description: req.body.description || undefined,
            rightsNotes: req.body.rightsNotes || undefined,
        });
        const brand = await (0, db_1.get)("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant.id);
        if (!brand)
            throw (0, errors_1.badRequest)("Select a brand that belongs to this organization.");
        const inspected = await (0, images_1.inspectImage)(req.file.buffer);
        await (0, usage_1.assertCanAddAsset)(req.tenant.id, req.file.buffer.length);
        const features = await (0, images_1.extractFeatures)(req.file.buffer);
        const thumbnail = await (0, images_1.makeThumbnail)(req.file.buffer);
        const assetId = (0, crypto_1.newId)("ast");
        const versionId = (0, crypto_1.newId)("ver");
        const ext = inspected.format === "jpeg" ? "jpg" : inspected.format;
        const objectKey = `tenants/${req.tenant.id}/assets/${assetId}/v1.${ext}`;
        const thumbKey = `tenants/${req.tenant.id}/assets/${assetId}/thumb-v1.webp`;
        await (0, storage_1.saveBuffer)(objectKey, req.file.buffer);
        await (0, storage_1.saveBuffer)(thumbKey, thumbnail);
        const checksum = (0, crypto_1.sha256)(req.file.buffer);
        const timestamp = (0, crypto_1.nowIso)();
        await (0, db_1.tx)(async () => {
            await (0, db_1.run)(`INSERT INTO assets (id, tenant_id, brand_id, asset_type, title, sku, product_url, collection, season, description,
             rights_notes, status, current_version, width, height, dhash, ahash, avg_color, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', 1, ?, ?, ?, ?, ?, ?, ?, ?)`, assetId, req.tenant.id, body.brandId, body.assetType, body.title, body.sku || null, body.productUrl || null, body.collection || null, body.season || null, body.description || null, body.rightsNotes || null, inspected.width, inspected.height, features.dhash, features.ahash, (0, images_1.colourFor)(features), req.user.id, timestamp, timestamp);
            await (0, db_1.run)(`INSERT INTO asset_versions (id, asset_id, tenant_id, version, object_key, thumb_key, original_name,
             mime, size_bytes, checksum_sha256, uploaded_by, created_at)
           VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`, versionId, assetId, req.tenant.id, objectKey, thumbKey, req.file.originalname.slice(0, 200), inspected.mime, req.file.buffer.length, checksum, req.user.id, timestamp);
        });
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "asset.uploaded",
            entityType: "asset",
            entityId: assetId,
            metadata: {
                brandId: body.brandId,
                title: body.title,
                sha256: checksum,
                dimensions: `${inspected.width}x${inspected.height}`,
                modelVersion: "brandshield-perceptual/1.0.0",
            },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({
            asset: await assetRow(req.tenant.id, assetId),
            processing: { status: "ready", signals: features },
        });
    }
    catch (error) {
        next(error);
    }
});
/* -------------------- bulk import from a Shopify product export -------------------- */
router.post("/import/shopify", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.manage"), csvUpload.single("file"), async (req, res, next) => {
    try {
        if (!req.file)
            throw (0, errors_1.badRequest)("Choose the Shopify product export (.csv).");
        const body = (0, http_1.parse)(zod_1.z.object({
            brandId: zod_1.z.string().min(3),
            storeUrl: zod_1.z.string().trim().url().max(200),
        }), { brandId: req.body.brandId, storeUrl: req.body.storeUrl });
        const brand = await (0, db_1.get)("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant.id);
        if (!brand)
            throw (0, errors_1.badRequest)("Select a brand that belongs to this organization.");
        let job;
        try {
            job = (0, shopifyImport_1.startShopifyImport)({
                tenantId: req.tenant.id,
                userId: req.user.id,
                userEmail: req.user.email,
                brandId: body.brandId,
                csv: req.file.buffer.toString("utf8"),
                storeUrl: body.storeUrl,
                ip: (0, http_1.clientIp)(req),
            });
        }
        catch (error) {
            throw (0, errors_1.badRequest)(error instanceof Error ? error.message : "Could not read the export file.");
        }
        res.status(202).json({ job });
    }
    catch (error) {
        next(error);
    }
});
router.post("/import/csv-urls", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.manage"), csvUpload.single("file"), async (req, res, next) => {
    try {
        if (!req.file)
            throw (0, errors_1.badRequest)("Choose a CSV file with a column of page URLs.");
        const body = (0, http_1.parse)(zod_1.z.object({ brandId: zod_1.z.string().min(3) }), { brandId: req.body.brandId });
        const brand = await (0, db_1.get)("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant.id);
        if (!brand)
            throw (0, errors_1.badRequest)("Select a brand that belongs to this organization.");
        let job;
        try {
            job = (0, shopifyImport_1.startCsvUrlImport)({
                tenantId: req.tenant.id,
                userId: req.user.id,
                userEmail: req.user.email,
                brandId: body.brandId,
                csv: req.file.buffer.toString("utf8"),
                ip: (0, http_1.clientIp)(req),
            });
        }
        catch (error) {
            throw (0, errors_1.badRequest)(error instanceof Error ? error.message : "Could not read the CSV file.");
        }
        res.status(202).json({ job });
    }
    catch (error) {
        next(error);
    }
});
router.get("/import/:jobId", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.manage"), (req, res, next) => {
    const job = (0, shopifyImport_1.getImportJob)(req.tenant.id, String(req.params.jobId));
    if (!job)
        return next((0, errors_1.notFound)("Import not found."));
    res.json({ job });
});
router.get("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.view"), async (req, res, next) => {
    try {
        const asset = await assetRow(req.tenant.id, req.params.id);
        const versions = await (0, db_1.all)(`SELECT id, version, object_key, thumb_key, original_name, mime, size_bytes, checksum_sha256, created_at
       FROM asset_versions WHERE asset_id = ? AND tenant_id = ? ORDER BY version DESC`, req.params.id, req.tenant.id);
        const detections = await (0, db_1.all)(`SELECT m.id, m.score, m.priority, m.review_status, m.reviewed_at,
              sr.found_url, sr.domain, sr.page_title, sr.is_mock, sr.discovered_at,
              t.id AS takedown_request_id, t.status AS takedown_status
       FROM matches m JOIN scan_results sr ON sr.id = m.scan_result_id
       LEFT JOIN takedown_requests t ON t.match_id = m.id
       WHERE m.asset_id = ? AND m.tenant_id = ? ORDER BY m.score DESC LIMIT 25`, req.params.id, req.tenant.id);
        res.json({ asset, versions, detections });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.manage"), async (req, res, next) => {
    try {
        const existing = await assetRow(req.tenant.id, req.params.id);
        const body = (0, http_1.parse)(metaSchema.partial().omit({ brandId: true }), req.body);
        const before = {
            title: existing.title,
            collection: existing.collection,
            sku: existing.sku,
            rights_notes: existing.rights_notes,
        };
        await (0, db_1.run)(`UPDATE assets SET title = COALESCE(?, title), asset_type = COALESCE(?, asset_type), sku = COALESCE(?, sku),
        product_url = COALESCE(?, product_url),
        collection = COALESCE(?, collection), season = COALESCE(?, season), description = COALESCE(?, description),
        rights_notes = COALESCE(?, rights_notes), updated_at = ?
       WHERE id = ? AND tenant_id = ?`, body.title ?? null, body.assetType ?? null, body.sku || null, body.productUrl || null, body.collection || null, body.season || null, body.description || null, body.rightsNotes || null, (0, crypto_1.nowIso)(), req.params.id, req.tenant.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "asset.updated",
            entityType: "asset",
            entityId: req.params.id,
            metadata: { before, changed: Object.keys(body) },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ asset: await assetRow(req.tenant.id, req.params.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/versions", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("assets.manage"), upload.single("file"), async (req, res, next) => {
    try {
        const asset = await (0, db_1.get)(`SELECT a.id, a.brand_id, a.title, a.current_version, v.object_key, v.thumb_key
         FROM assets a JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
         WHERE a.id = ? AND a.tenant_id = ?`, req.params.id, req.tenant.id);
        if (!asset)
            throw (0, errors_1.notFound)("Asset not found.");
        if (!req.file)
            throw (0, errors_1.badRequest)("Choose a replacement image.");
        const inspected = await (0, images_1.inspectImage)(req.file.buffer);
        await (0, usage_1.assertStorage)(req.tenant.id, req.file.buffer.length);
        const features = await (0, images_1.extractFeatures)(req.file.buffer);
        const thumbnail = await (0, images_1.makeThumbnail)(req.file.buffer);
        const nextVersion = asset.current_version + 1;
        const ext = inspected.format === "jpeg" ? "jpg" : inspected.format;
        const objectKey = `tenants/${req.tenant.id}/assets/${asset.id}/v${nextVersion}.${ext}`;
        const thumbKey = `tenants/${req.tenant.id}/assets/${asset.id}/thumb-v${nextVersion}.webp`;
        await (0, storage_1.saveBuffer)(objectKey, req.file.buffer);
        await (0, storage_1.saveBuffer)(thumbKey, thumbnail);
        const checksum = (0, crypto_1.sha256)(req.file.buffer);
        const timestamp = (0, crypto_1.nowIso)();
        await (0, db_1.tx)(async () => {
            await (0, db_1.run)(`INSERT INTO asset_versions (id, asset_id, tenant_id, version, object_key, thumb_key, original_name,
             mime, size_bytes, checksum_sha256, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, (0, crypto_1.newId)("ver"), asset.id, req.tenant.id, nextVersion, objectKey, thumbKey, req.file.originalname.slice(0, 200), inspected.mime, req.file.buffer.length, checksum, req.user.id, timestamp);
            await (0, db_1.run)(`UPDATE assets SET current_version = ?, width = ?, height = ?, dhash = ?, ahash = ?, avg_color = ?,
             status = 'ready', updated_at = ? WHERE id = ?`, nextVersion, inspected.width, inspected.height, features.dhash, features.ahash, (0, images_1.colourFor)(features), timestamp, asset.id);
        });
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "asset.version.uploaded",
            entityType: "asset",
            entityId: asset.id,
            metadata: { version: nextVersion, sha256: checksum },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ asset: await assetRow(req.tenant.id, asset.id) });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=assets.js.map