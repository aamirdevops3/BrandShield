import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { all, get, run, tx } from "../db";
import { newId, nowIso, sha256 } from "../lib/crypto";
import { AppError, badRequest, notFound } from "../lib/errors";
import { parse, clientIp } from "../middleware/http";
import { requireAuth, requirePermission, requireTenant, requireAnyPermission } from "../middleware/auth";
import { assertCanAddBrand, assertStorage } from "../services/usage";
import { recordAudit } from "../services/audit";
import { signDownload, saveBuffer, fileSize } from "../services/storage";
import { inspectImage } from "../services/images";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const brandSchema = z.object({
  brandName: z.string().trim().min(2).max(120),
  website: z.string().trim().url().max(500).optional().or(z.literal("")),
  legalEntity: z.string().trim().max(200).optional(),
  country: z.string().trim().max(80).optional(),
  contactEmail: z.string().trim().email().max(254).optional().or(z.literal("")),
  contactPhone: z.string().trim().max(60).optional(),
  contactAddress: z.string().trim().max(500).optional(),
  description: z.string().trim().max(2000).optional(),
});

async function brandForTenant(tenantId: string, brandId: string): Promise<Record<string, unknown>> {
  const brand = await get<Record<string, unknown>>(
    `SELECT b.*,
      (SELECT COUNT(*) FROM assets a WHERE a.brand_id = b.id AND a.tenant_id = b.tenant_id) AS asset_count,
      (SELECT COUNT(*) FROM takedown_requests t WHERE t.brand_id = b.id AND t.tenant_id = b.tenant_id) AS takedown_count,
      (SELECT COUNT(*) FROM claimant_authorizations ca WHERE ca.brand_id = b.id AND ca.approval_status = 'approved') AS approved_authorizations,
      (SELECT MAX(finished_at) FROM scans s WHERE s.brand_id = b.id AND s.tenant_id = b.tenant_id) AS last_scan_at
     FROM brands b WHERE b.id = ? AND b.tenant_id = ?`,
    brandId,
    tenantId,
  );
  if (!brand) throw notFound("Brand not found.");
  return brand;
}

router.get("/", requireAuth, requireTenant, requirePermission("brands.view"), async (req, res) => {
  const rows = await all(
    `SELECT b.*,
      (SELECT COUNT(*) FROM assets a WHERE a.brand_id = b.id AND a.tenant_id = b.tenant_id) AS asset_count,
      (SELECT COUNT(*) FROM takedown_requests t WHERE t.brand_id = b.id AND t.tenant_id = b.tenant_id) AS takedown_count,
      (SELECT COUNT(*) FROM claimant_authorizations ca WHERE ca.brand_id = b.id AND ca.approval_status = 'approved') AS approved_authorizations,
      (SELECT MAX(finished_at) FROM scans s WHERE s.brand_id = b.id AND s.tenant_id = b.tenant_id) AS last_scan_at
     FROM brands b WHERE b.tenant_id = ? ORDER BY b.created_at`,
    req.tenant!.id,
  );
  res.json({ brands: rows });
});

router.post("/", requireAuth, requireTenant, requirePermission("brands.manage"), async (req, res, next) => {
  try {
    const body = parse(brandSchema, req.body);
    await assertCanAddBrand(req.tenant!.id);
    const id = newId("brd");
    const slugBase = body.brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "brand";
    let slug = slugBase;
    let n = 2;
    while (await get("SELECT id FROM brands WHERE tenant_id = ? AND slug = ?", req.tenant!.id, slug)) {
      slug = `${slugBase}-${n}`;
      n += 1;
    }
    await run(
      `INSERT INTO brands (id, tenant_id, brand_name, slug, website, legal_entity, country, contact_email,
        contact_phone, contact_address, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      req.tenant!.id,
      body.brandName,
      slug,
      body.website || null,
      body.legalEntity || null,
      body.country || null,
      body.contactEmail || null,
      body.contactPhone || null,
      body.contactAddress || null,
      body.description || null,
      nowIso(),
      nowIso(),
    );
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "brand.created",
      entityType: "brand",
      entityId: id,
      metadata: { brandName: body.brandName },
      ip: clientIp(req),
    });
    res.status(201).json({ brand: await get("SELECT * FROM brands WHERE id = ?", id) });
  } catch (error) {
    next(error);
  }
});

router.get("/:id", requireAuth, requireTenant, requirePermission("brands.view"), async (req, res, next) => {
  try {
    const brand = await brandForTenant(req.tenant!.id, req.params.id);
    const authorizations = await all(
      `SELECT ca.*, u.display_name AS claimant_name, u.email AS claimant_email,
        (SELECT COUNT(*) FROM documents d WHERE d.authorization_id = ca.id) AS document_count
       FROM claimant_authorizations ca LEFT JOIN users u ON u.id = ca.user_id
       WHERE ca.brand_id = ? AND ca.tenant_id = ? ORDER BY ca.created_at DESC`,
      req.params.id,
      req.tenant!.id,
    );
    const documents = await all(
      `SELECT id, title, doc_type, mime, size_bytes, checksum_sha256, authorization_id, created_at
       FROM documents WHERE tenant_id = ? AND brand_id = ? ORDER BY created_at DESC`,
      req.tenant!.id,
      req.params.id,
    );
    const members = await all(
      `SELECT m.user_id, m.role, u.display_name, u.email, u.email_verified_at
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ? AND m.status = 'active' ORDER BY u.display_name`,
      req.tenant!.id,
    );
    res.json({ brand, authorizations, documents, members });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id", requireAuth, requireTenant, requirePermission("brands.manage"), async (req, res, next) => {
  try {
    const existing = await brandForTenant(req.tenant!.id, req.params.id);
    const body = parse(brandSchema.partial(), req.body);
    await run(
      `UPDATE brands SET brand_name = COALESCE(?, brand_name), website = COALESCE(?, website),
        legal_entity = COALESCE(?, legal_entity), country = COALESCE(?, country),
        contact_email = COALESCE(?, contact_email), contact_phone = COALESCE(?, contact_phone),
        contact_address = COALESCE(?, contact_address), description = COALESCE(?, description), updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      body.brandName ?? null,
      body.website || null,
      body.legalEntity || null,
      body.country || null,
      body.contactEmail || null,
      body.contactPhone || null,
      body.contactAddress || null,
      body.description || null,
      nowIso(),
      req.params.id,
      req.tenant!.id,
    );
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "brand.updated",
      entityType: "brand",
      entityId: req.params.id,
      metadata: { before: { brand_name: existing.brand_name }, changed: Object.keys(body) },
      ip: clientIp(req),
    });
    res.json({ brand: await get("SELECT * FROM brands WHERE id = ?", req.params.id) });
  } catch (error) {
    next(error);
  }
});

const authorizationSchema = z.object({
  userId: z.string().min(3),
  authorityType: z.enum(["copyright_owner", "authorized_agent", "trademark_owner", "other"]),
  registrationReference: z.string().trim().max(200).optional(),
  validFrom: z.string().date().optional(),
  validUntil: z.string().date().optional(),
  notes: z.string().trim().max(1000).optional(),
});

router.post(
  "/:id/authorizations",
  requireAuth,
  requireTenant,
  requirePermission("authorizations.manage"),
  async (req, res, next) => {
    try {
      const brand = await brandForTenant(req.tenant!.id, req.params.id);
      const body = parse(authorizationSchema, req.body);
      const member = await get<{ id: string; display_name: string }>(
        `SELECT u.id, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.tenant_id = ? AND m.user_id = ? AND m.status = 'active'`,
        req.tenant!.id,
        body.userId,
      );
      if (!member) throw badRequest("The claimant must be an active member of this organization.");
      if (body.validFrom && body.validUntil && body.validUntil < body.validFrom) {
        throw badRequest("The authorisation expiry date must be after its start date.");
      }
      const id = newId("aut");
      await run(
        `INSERT INTO claimant_authorizations (id, tenant_id, brand_id, user_id, authority_type, registration_reference,
           valid_from, valid_until, approval_status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
        id,
        req.tenant!.id,
        String(brand.id),
        body.userId,
        body.authorityType,
        body.registrationReference || null,
        body.validFrom || null,
        body.validUntil || null,
        body.notes || null,
        req.user!.id,
        nowIso(),
        nowIso(),
      );
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "authorization.created",
        entityType: "claimant_authorization",
        entityId: id,
        metadata: { brandId: brand.id, userId: body.userId, authorityType: body.authorityType },
        ip: clientIp(req),
      });
      res.status(201).json({ authorization: await get("SELECT * FROM claimant_authorizations WHERE id = ?", id) });
    } catch (error) {
      next(error);
    }
  },
);

router.patch(
  "/:brandId/authorizations/:id",
  requireAuth,
  requireTenant,
  requirePermission("authorizations.manage"),
  async (req, res, next) => {
    try {
      const existing = await get<Record<string, unknown>>(
        "SELECT * FROM claimant_authorizations WHERE id = ? AND brand_id = ? AND tenant_id = ?",
        req.params.id,
        req.params.brandId,
        req.tenant!.id,
      );
      if (!existing) throw notFound("Authorisation record not found.");
      const body = parse(
        z.object({
          approvalStatus: z.enum(["pending", "approved", "rejected", "expired"]).optional(),
          notes: z.string().trim().max(1000).optional(),
          registrationReference: z.string().trim().max(200).optional(),
          validUntil: z.string().date().nullable().optional(),
        }),
        req.body,
      );
      if (body.approvalStatus === "approved") {
        const docs = (await get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM documents WHERE tenant_id = ? AND authorization_id = ?",
          req.tenant!.id,
          String(existing.id),
        ))?.count ?? 0;
        if (docs === 0 && !existing.registration_reference && !body.registrationReference) {
          throw badRequest(
            "Attach a supporting document or record a registration reference before approving this authorisation.",
          );
        }
      }
      await run(
        `UPDATE claimant_authorizations SET approval_status = COALESCE(?, approval_status),
           notes = COALESCE(?, notes), registration_reference = COALESCE(?, registration_reference),
           valid_until = COALESCE(?, valid_until), updated_at = ?
         WHERE id = ?`,
        body.approvalStatus ?? null,
        body.notes ?? null,
        body.registrationReference ?? null,
        body.validUntil === undefined ? null : body.validUntil,
        nowIso(),
        req.params.id,
      );
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: body.approvalStatus === "approved" ? "authorization.approved" : "authorization.updated",
        entityType: "claimant_authorization",
        entityId: req.params.id,
        metadata: { before: existing.approval_status, after: body.approvalStatus ?? existing.approval_status },
        ip: clientIp(req),
      });
      res.json({ authorization: await get("SELECT * FROM claimant_authorizations WHERE id = ?", req.params.id) });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/:id/documents",
  requireAuth,
  requireTenant,
  requirePermission("authorizations.manage"),
  upload.single("file"),
  async (req, res, next) => {
    try {
      const brand = await brandForTenant(req.tenant!.id, req.params.id);
      if (!req.file) throw badRequest("Attach a document file.");
      const title = (req.body.title as string | undefined)?.trim() || req.file.originalname;
      const docType = (req.body.docType as string | undefined) ?? "authorization_letter";
      if (!["authorization_letter", "registration", "ownership", "other"].includes(docType)) {
        throw badRequest("Unknown document type.");
      }
      const mime = req.file.mimetype;
      if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)) {
        throw new AppError(415, "unsupported_media_type", "Documents must be PDF, JPG, PNG or WebP.");
      }
      if (mime !== "application/pdf") await inspectImage(req.file.buffer);
      const authorizationId = (req.body.authorizationId as string | undefined) || null;
      if (authorizationId) {
        const auth = await get(
          "SELECT id FROM claimant_authorizations WHERE id = ? AND brand_id = ? AND tenant_id = ?",
          authorizationId,
          req.params.id,
          req.tenant!.id,
        );
        if (!auth) throw badRequest("The authorisation record does not belong to this brand.");
      }
      const id = newId("doc");
      const ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1];
      const objectKey = `tenants/${req.tenant!.id}/brands/${brand.id}/documents/${id}.${ext}`;
      await assertStorage(req.tenant!.id, req.file.buffer.length);
      await saveBuffer(objectKey, req.file.buffer);
      const checksum = sha256(req.file.buffer);
      const size = await fileSize(objectKey);
      await run(
        `INSERT INTO documents (id, tenant_id, brand_id, authorization_id, title, doc_type, object_key,
           original_name, mime, size_bytes, checksum_sha256, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        req.tenant!.id,
        String(brand.id),
        authorizationId,
        title.slice(0, 200),
        docType,
        objectKey,
        req.file.originalname.slice(0, 200),
        mime,
        size,
        checksum,
        req.user!.id,
        nowIso(),
      );
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "document.uploaded",
        entityType: "document",
        entityId: id,
        metadata: { brandId: brand.id, title, sha256: checksum, documentType: docType },
        ip: clientIp(req),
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
    } catch (error) {
      next(error);
    }
  },
);

router.get(
  "/:id/documents/:documentId",
  requireAuth,
  requireTenant,
  requireAnyPermission(["authorizations.manage", "audit.view"]),
  async (req, res, next) => {
    try {
      await brandForTenant(req.tenant!.id, req.params.id);
      const doc = await get<{ id: string; object_key: string; original_name: string }>(
        "SELECT id, object_key, original_name FROM documents WHERE id = ? AND brand_id = ? AND tenant_id = ?",
        req.params.documentId,
        req.params.id,
        req.tenant!.id,
      );
      if (!doc) throw notFound("Document not found.");
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "document.downloaded",
        entityType: "document",
        entityId: doc.id,
        metadata: { brandId: req.params.id },
        ip: clientIp(req),
      });
      const url = `/api/files/download?token=${encodeURIComponent(
        signDownload(doc.object_key, req.tenant!.id, req.user!.id, 300, doc.original_name),
      )}`;
      res.json({ url, expiresInSeconds: 300 });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
