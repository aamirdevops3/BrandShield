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
const storage_1 = require("../services/storage");
const images_1 = require("../services/images");
const router = (0, express_1.Router)();
const upload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const brandSchema = zod_1.z.object({
    brandName: zod_1.z.string().trim().min(2).max(120),
    website: zod_1.z.string().trim().url().max(500).optional().or(zod_1.z.literal("")),
    legalEntity: zod_1.z.string().trim().max(200).optional(),
    country: zod_1.z.string().trim().max(80).optional(),
    contactEmail: zod_1.z.string().trim().email().max(254).optional().or(zod_1.z.literal("")),
    contactPhone: zod_1.z.string().trim().max(60).optional(),
    contactAddress: zod_1.z.string().trim().max(500).optional(),
    description: zod_1.z.string().trim().max(2000).optional(),
});
async function brandForTenant(tenantId, brandId) {
    const brand = await (0, db_1.get)(`SELECT b.*,
      (SELECT COUNT(*) FROM assets a WHERE a.brand_id = b.id AND a.tenant_id = b.tenant_id) AS asset_count,
      (SELECT COUNT(*) FROM takedown_requests t WHERE t.brand_id = b.id AND t.tenant_id = b.tenant_id) AS takedown_count,
      (SELECT COUNT(*) FROM claimant_authorizations ca WHERE ca.brand_id = b.id AND ca.approval_status = 'approved') AS approved_authorizations,
      (SELECT MAX(finished_at) FROM scans s WHERE s.brand_id = b.id AND s.tenant_id = b.tenant_id) AS last_scan_at
     FROM brands b WHERE b.id = ? AND b.tenant_id = ?`, brandId, tenantId);
    if (!brand)
        throw (0, errors_1.notFound)("Brand not found.");
    return brand;
}
router.get("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("brands.view"), async (req, res) => {
    const rows = await (0, db_1.all)(`SELECT b.*,
      (SELECT COUNT(*) FROM assets a WHERE a.brand_id = b.id AND a.tenant_id = b.tenant_id) AS asset_count,
      (SELECT COUNT(*) FROM takedown_requests t WHERE t.brand_id = b.id AND t.tenant_id = b.tenant_id) AS takedown_count,
      (SELECT COUNT(*) FROM claimant_authorizations ca WHERE ca.brand_id = b.id AND ca.approval_status = 'approved') AS approved_authorizations,
      (SELECT MAX(finished_at) FROM scans s WHERE s.brand_id = b.id AND s.tenant_id = b.tenant_id) AS last_scan_at
     FROM brands b WHERE b.tenant_id = ? ORDER BY b.created_at`, req.tenant.id);
    res.json({ brands: rows });
});
router.post("/", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("brands.manage"), async (req, res, next) => {
    try {
        const body = (0, http_1.parse)(brandSchema, req.body);
        await (0, usage_1.assertCanAddBrand)(req.tenant.id);
        const id = (0, crypto_1.newId)("brd");
        const slugBase = body.brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "brand";
        let slug = slugBase;
        let n = 2;
        while (await (0, db_1.get)("SELECT id FROM brands WHERE tenant_id = ? AND slug = ?", req.tenant.id, slug)) {
            slug = `${slugBase}-${n}`;
            n += 1;
        }
        await (0, db_1.run)(`INSERT INTO brands (id, tenant_id, brand_name, slug, website, legal_entity, country, contact_email,
        contact_phone, contact_address, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, req.tenant.id, body.brandName, slug, body.website || null, body.legalEntity || null, body.country || null, body.contactEmail || null, body.contactPhone || null, body.contactAddress || null, body.description || null, (0, crypto_1.nowIso)(), (0, crypto_1.nowIso)());
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "brand.created",
            entityType: "brand",
            entityId: id,
            metadata: { brandName: body.brandName },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ brand: await (0, db_1.get)("SELECT * FROM brands WHERE id = ?", id) });
    }
    catch (error) {
        next(error);
    }
});
router.get("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("brands.view"), async (req, res, next) => {
    try {
        const brand = await brandForTenant(req.tenant.id, req.params.id);
        const authorizations = await (0, db_1.all)(`SELECT ca.*, u.display_name AS claimant_name, u.email AS claimant_email,
        (SELECT COUNT(*) FROM documents d WHERE d.authorization_id = ca.id) AS document_count
       FROM claimant_authorizations ca LEFT JOIN users u ON u.id = ca.user_id
       WHERE ca.brand_id = ? AND ca.tenant_id = ? ORDER BY ca.created_at DESC`, req.params.id, req.tenant.id);
        const documents = await (0, db_1.all)(`SELECT id, title, doc_type, mime, size_bytes, checksum_sha256, authorization_id, created_at
       FROM documents WHERE tenant_id = ? AND brand_id = ? ORDER BY created_at DESC`, req.tenant.id, req.params.id);
        const members = await (0, db_1.all)(`SELECT m.user_id, m.role, u.display_name, u.email, u.email_verified_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ? AND m.status = 'active' ORDER BY u.display_name`, req.tenant.id);
        res.json({ brand, authorizations, documents, members });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("brands.manage"), async (req, res, next) => {
    try {
        const existing = await brandForTenant(req.tenant.id, req.params.id);
        const body = (0, http_1.parse)(brandSchema.partial(), req.body);
        await (0, db_1.run)(`UPDATE brands SET brand_name = COALESCE(?, brand_name), website = COALESCE(?, website),
        legal_entity = COALESCE(?, legal_entity), country = COALESCE(?, country),
        contact_email = COALESCE(?, contact_email), contact_phone = COALESCE(?, contact_phone),
        contact_address = COALESCE(?, contact_address), description = COALESCE(?, description), updated_at = ?
       WHERE id = ? AND tenant_id = ?`, body.brandName ?? null, body.website || null, body.legalEntity || null, body.country || null, body.contactEmail || null, body.contactPhone || null, body.contactAddress || null, body.description || null, (0, crypto_1.nowIso)(), req.params.id, req.tenant.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "brand.updated",
            entityType: "brand",
            entityId: req.params.id,
            metadata: { before: { brand_name: existing.brand_name }, changed: Object.keys(body) },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ brand: await (0, db_1.get)("SELECT * FROM brands WHERE id = ?", req.params.id) });
    }
    catch (error) {
        next(error);
    }
});
const authorizationSchema = zod_1.z.object({
    userId: zod_1.z.string().min(3),
    authorityType: zod_1.z.enum(["copyright_owner", "authorized_agent", "trademark_owner", "other"]),
    registrationReference: zod_1.z.string().trim().max(200).optional(),
    validFrom: zod_1.z.string().date().optional(),
    validUntil: zod_1.z.string().date().optional(),
    notes: zod_1.z.string().trim().max(1000).optional(),
});
router.post("/:id/authorizations", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("authorizations.manage"), async (req, res, next) => {
    try {
        const brand = await brandForTenant(req.tenant.id, req.params.id);
        const body = (0, http_1.parse)(authorizationSchema, req.body);
        const member = await (0, db_1.get)(`SELECT u.id, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.tenant_id = ? AND m.user_id = ? AND m.status = 'active'`, req.tenant.id, body.userId);
        if (!member)
            throw (0, errors_1.badRequest)("The claimant must be an active member of this organization.");
        if (body.validFrom && body.validUntil && body.validUntil < body.validFrom) {
            throw (0, errors_1.badRequest)("The authorisation expiry date must be after its start date.");
        }
        const id = (0, crypto_1.newId)("aut");
        await (0, db_1.run)(`INSERT INTO claimant_authorizations (id, tenant_id, brand_id, user_id, authority_type, registration_reference,
           valid_from, valid_until, approval_status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`, id, req.tenant.id, String(brand.id), body.userId, body.authorityType, body.registrationReference || null, body.validFrom || null, body.validUntil || null, body.notes || null, req.user.id, (0, crypto_1.nowIso)(), (0, crypto_1.nowIso)());
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "authorization.created",
            entityType: "claimant_authorization",
            entityId: id,
            metadata: { brandId: brand.id, userId: body.userId, authorityType: body.authorityType },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({ authorization: await (0, db_1.get)("SELECT * FROM claimant_authorizations WHERE id = ?", id) });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/:brandId/authorizations/:id", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("authorizations.manage"), async (req, res, next) => {
    try {
        const existing = await (0, db_1.get)("SELECT * FROM claimant_authorizations WHERE id = ? AND brand_id = ? AND tenant_id = ?", req.params.id, req.params.brandId, req.tenant.id);
        if (!existing)
            throw (0, errors_1.notFound)("Authorisation record not found.");
        const body = (0, http_1.parse)(zod_1.z.object({
            approvalStatus: zod_1.z.enum(["pending", "approved", "rejected", "expired"]).optional(),
            notes: zod_1.z.string().trim().max(1000).optional(),
            registrationReference: zod_1.z.string().trim().max(200).optional(),
            validUntil: zod_1.z.string().date().nullable().optional(),
        }), req.body);
        if (body.approvalStatus === "approved") {
            const docs = (await (0, db_1.get)("SELECT COUNT(*) AS count FROM documents WHERE tenant_id = ? AND authorization_id = ?", req.tenant.id, String(existing.id)))?.count ?? 0;
            if (docs === 0 && !existing.registration_reference && !body.registrationReference) {
                throw (0, errors_1.badRequest)("Attach a supporting document or record a registration reference before approving this authorisation.");
            }
        }
        await (0, db_1.run)(`UPDATE claimant_authorizations SET approval_status = COALESCE(?, approval_status),
           notes = COALESCE(?, notes), registration_reference = COALESCE(?, registration_reference),
           valid_until = COALESCE(?, valid_until), updated_at = ?
         WHERE id = ?`, body.approvalStatus ?? null, body.notes ?? null, body.registrationReference ?? null, body.validUntil === undefined ? null : body.validUntil, (0, crypto_1.nowIso)(), req.params.id);
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: body.approvalStatus === "approved" ? "authorization.approved" : "authorization.updated",
            entityType: "claimant_authorization",
            entityId: req.params.id,
            metadata: { before: existing.approval_status, after: body.approvalStatus ?? existing.approval_status },
            ip: (0, http_1.clientIp)(req),
        });
        res.json({ authorization: await (0, db_1.get)("SELECT * FROM claimant_authorizations WHERE id = ?", req.params.id) });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/documents", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requirePermission)("authorizations.manage"), upload.single("file"), async (req, res, next) => {
    try {
        const brand = await brandForTenant(req.tenant.id, req.params.id);
        if (!req.file)
            throw (0, errors_1.badRequest)("Attach a document file.");
        const title = req.body.title?.trim() || req.file.originalname;
        const docType = req.body.docType ?? "authorization_letter";
        if (!["authorization_letter", "registration", "ownership", "other"].includes(docType)) {
            throw (0, errors_1.badRequest)("Unknown document type.");
        }
        const mime = req.file.mimetype;
        if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)) {
            throw new errors_1.AppError(415, "unsupported_media_type", "Documents must be PDF, JPG, PNG or WebP.");
        }
        if (mime !== "application/pdf")
            await (0, images_1.inspectImage)(req.file.buffer);
        const authorizationId = req.body.authorizationId || null;
        if (authorizationId) {
            const auth = await (0, db_1.get)("SELECT id FROM claimant_authorizations WHERE id = ? AND brand_id = ? AND tenant_id = ?", authorizationId, req.params.id, req.tenant.id);
            if (!auth)
                throw (0, errors_1.badRequest)("The authorisation record does not belong to this brand.");
        }
        const id = (0, crypto_1.newId)("doc");
        const ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1];
        const objectKey = `tenants/${req.tenant.id}/brands/${brand.id}/documents/${id}.${ext}`;
        await (0, usage_1.assertStorage)(req.tenant.id, req.file.buffer.length);
        await (0, storage_1.saveBuffer)(objectKey, req.file.buffer);
        const checksum = (0, crypto_1.sha256)(req.file.buffer);
        const size = await (0, storage_1.fileSize)(objectKey);
        await (0, db_1.run)(`INSERT INTO documents (id, tenant_id, brand_id, authorization_id, title, doc_type, object_key,
           original_name, mime, size_bytes, checksum_sha256, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, req.tenant.id, String(brand.id), authorizationId, title.slice(0, 200), docType, objectKey, req.file.originalname.slice(0, 200), mime, size, checksum, req.user.id, (0, crypto_1.nowIso)());
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "document.uploaded",
            entityType: "document",
            entityId: id,
            metadata: { brandId: brand.id, title, sha256: checksum, documentType: docType },
            ip: (0, http_1.clientIp)(req),
        });
        res.status(201).json({
            document: {
                id,
                title,
                doc_type: docType,
                mime,
                size_bytes: size,
                checksum_sha256: checksum,
                authorization_id: authorizationId,
            },
        });
    }
    catch (error) {
        next(error);
    }
});
router.get("/:id/documents/:documentId", auth_1.requireAuth, auth_1.requireTenant, (0, auth_1.requireAnyPermission)(["authorizations.manage", "audit.view"]), async (req, res, next) => {
    try {
        await brandForTenant(req.tenant.id, req.params.id);
        const doc = await (0, db_1.get)("SELECT id, object_key, original_name FROM documents WHERE id = ? AND brand_id = ? AND tenant_id = ?", req.params.documentId, req.params.id, req.tenant.id);
        if (!doc)
            throw (0, errors_1.notFound)("Document not found.");
        await (0, audit_1.recordAudit)({
            tenantId: req.tenant.id,
            actor: { id: req.user.id, email: req.user.email },
            action: "document.downloaded",
            entityType: "document",
            entityId: doc.id,
            metadata: { brandId: req.params.id },
            ip: (0, http_1.clientIp)(req),
        });
        const url = `/api/files/download?token=${encodeURIComponent((0, storage_1.signDownload)(doc.object_key, req.tenant.id, req.user.id, 300, doc.original_name))}`;
        res.json({ url, expiresInSeconds: 300 });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=brands.js.map