import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { all, get, run, tx } from "../db";
import { newId, nowIso, sha256 } from "../lib/crypto";
import { badRequest, notFound } from "../lib/errors";
import { parse, clientIp } from "../middleware/http";
import { requireAuth, requirePermission, requireTenant } from "../middleware/auth";
import { assertCanAddAsset, assertStorage } from "../services/usage";
import { recordAudit } from "../services/audit";
import {
  extractFeatures,
  inspectImage,
  makeThumbnail,
  colourFor,
  MAX_IMAGE_BYTES,
} from "../services/images";
import { saveBuffer, fileSize, removeFile } from "../services/storage";
import { getImportJob, startCollectionImport, startCsvUrlImport, startShopifyImport } from "../services/shopifyImport";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES } });
const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

const ASSET_TYPES = [
  "product_photo",
  "campaign_image",
  "logo",
  "artwork",
  "textile_print",
  "design_drawing",
  "product_description",
  "other",
] as const;

const metaSchema = z.object({
  brandId: z.string().min(3),
  title: z.string().trim().min(1).max(160),
  assetType: z.enum(ASSET_TYPES),
  sku: z.string().trim().max(80).optional(),
  productUrl: z.string().trim().url().max(2000).optional(),
  collection: z.string().trim().max(120).optional(),
  season: z.string().trim().max(80).optional(),
  description: z.string().trim().max(2000).optional(),
  rightsNotes: z.string().trim().max(2000).optional(),
});

async function assetRow(tenantId: string, assetId: string): Promise<Record<string, unknown>> {
  const row = await get<Record<string, unknown>>(
    `SELECT a.*, b.brand_name, v.object_key, v.thumb_key, v.mime, v.size_bytes, v.original_name,
            v.checksum_sha256, v.version AS current_version_number
     FROM assets a JOIN brands b ON b.id = a.brand_id
     JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
     WHERE a.id = ? AND a.tenant_id = ?`,
    assetId,
    tenantId,
  );
  if (!row) throw notFound("Asset not found.");
  return row;
}

router.get("/", requireAuth, requireTenant, requirePermission("assets.view"), async (req, res) => {
  const filters: string[] = ["a.tenant_id = ?"];
  const params: (string | number)[] = [req.tenant!.id];
  const brandId = req.query.brandId as string | undefined;
  const assetType = req.query.type as string | undefined;
  const collection = req.query.collection as string | undefined;
  const status = req.query.status as string | undefined;
  const search = (req.query.q as string | undefined)?.trim();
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
    const rows = await all(
      `SELECT a.id, a.brand_id, a.title, a.sku, a.collection, a.asset_type, a.status
       FROM assets a
       WHERE ${filters.join(" AND ")}
       ORDER BY a.created_at DESC`,
      ...params,
    );
    res.json({ assets: rows, collections: [] });
    return;
  }
  // Paging: `limit` (1-200) and `offset`. Without `limit` the legacy cap of 200 applies.
  const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit ?? ""), 10) || 200));
  const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? ""), 10) || 0);
  const total =
    (await get<{ count: number }>(`SELECT COUNT(*) AS count FROM assets a WHERE ${filters.join(" AND ")}`, ...params))?.count ?? 0;
  const assets = await all(
    `SELECT a.*, b.brand_name, v.thumb_key, v.size_bytes, v.mime, v.checksum_sha256,
       (SELECT COUNT(*) FROM matches m WHERE m.asset_id = a.id AND m.review_status = 'confirmed') AS confirmed_matches,
       (SELECT COUNT(*) FROM matches m WHERE m.asset_id = a.id) AS total_matches
     FROM assets a JOIN brands b ON b.id = a.brand_id
     JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
     WHERE ${filters.join(" AND ")}
     ORDER BY CASE WHEN LOWER(COALESCE(a.collection, '')) LIKE 'best%seller%' THEN 0 ELSE 1 END, a.created_at DESC, a.id LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  const collections = (await all<{ collection: string }>(
    `SELECT collection FROM assets WHERE tenant_id = ? AND collection IS NOT NULL
     GROUP BY collection
     ORDER BY CASE WHEN LOWER(collection) LIKE 'best%seller%' THEN 0 ELSE 1 END, collection`,
    req.tenant!.id,
  )).map((row) => row.collection);
  res.json({ assets, collections, total, limit, offset });
});

router.post(
  "/",
  requireAuth,
  requireTenant,
  requirePermission("assets.manage"),
  upload.single("file"),
  async (req, res, next) => {
    try {
      if (!req.file) throw badRequest("Choose an image to upload.");
      const body = parse(metaSchema, {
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
      const brand = await get<{ id: string }>(
        "SELECT id FROM brands WHERE id = ? AND tenant_id = ?",
        body.brandId,
        req.tenant!.id,
      );
      if (!brand) throw badRequest("Select a brand that belongs to this organization.");

      const inspected = await inspectImage(req.file.buffer);
      await assertCanAddAsset(req.tenant!.id, req.file.buffer.length);
      const features = await extractFeatures(req.file.buffer);
      const thumbnail = await makeThumbnail(req.file.buffer);

      const assetId = newId("ast");
      const versionId = newId("ver");
      const ext = inspected.format === "jpeg" ? "jpg" : inspected.format;
      const objectKey = `tenants/${req.tenant!.id}/assets/${assetId}/v1.${ext}`;
      const thumbKey = `tenants/${req.tenant!.id}/assets/${assetId}/thumb-v1.webp`;
      await saveBuffer(objectKey, req.file.buffer);
      await saveBuffer(thumbKey, thumbnail);
      const checksum = sha256(req.file.buffer);
      const timestamp = nowIso();

      await tx(async () => {
        await run(
          `INSERT INTO assets (id, tenant_id, brand_id, asset_type, title, sku, product_url, collection, season, description,
             rights_notes, status, current_version, width, height, dhash, ahash, avg_color, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
          assetId,
          req.tenant!.id,
          body.brandId,
          body.assetType,
          body.title,
          body.sku || null,
          body.productUrl || null,
          body.collection || null,
          body.season || null,
          body.description || null,
          body.rightsNotes || null,
          inspected.width,
          inspected.height,
          features.dhash,
          features.ahash,
          colourFor(features),
          req.user!.id,
          timestamp,
          timestamp,
        );
        await run(
          `INSERT INTO asset_versions (id, asset_id, tenant_id, version, object_key, thumb_key, original_name,
             mime, size_bytes, checksum_sha256, uploaded_by, created_at)
           VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
          versionId,
          assetId,
          req.tenant!.id,
          objectKey,
          thumbKey,
          req.file!.originalname.slice(0, 200),
          inspected.mime,
          req.file!.buffer.length,
          checksum,
          req.user!.id,
          timestamp,
        );
      });

      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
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
        ip: clientIp(req),
      });

      res.status(201).json({
        asset: await assetRow(req.tenant!.id, assetId),
        processing: { status: "ready", signals: features },
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------- bulk import from a Shopify product export -------------------- */

router.post(
  "/import/shopify",
  requireAuth,
  requireTenant,
  requirePermission("assets.manage"),
  csvUpload.single("file"),
  async (req, res, next) => {
    try {
      if (!req.file) throw badRequest("Choose the Shopify product export (.csv).");
      const body = parse(
        z.object({
          brandId: z.string().min(3),
          storeUrl: z.string().trim().url().max(200),
        }),
        { brandId: req.body.brandId, storeUrl: req.body.storeUrl },
      );
      const brand = await get<{ id: string }>("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant!.id);
      if (!brand) throw badRequest("Select a brand that belongs to this organization.");
      let job;
      try {
        job = startShopifyImport({
          tenantId: req.tenant!.id,
          userId: req.user!.id,
          userEmail: req.user!.email,
          brandId: body.brandId,
          csv: req.file.buffer.toString("utf8"),
          storeUrl: body.storeUrl,
          ip: clientIp(req),
        });
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "Could not read the export file.");
      }
      res.status(202).json({ job });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/import/collection",
  requireAuth,
  requireTenant,
  requirePermission("assets.manage"),
  async (req, res, next) => {
    try {
      const body = parse(
        z.object({ brandId: z.string().min(3), collectionUrl: z.string().trim().url().max(300) }),
        { brandId: req.body?.brandId, collectionUrl: req.body?.collectionUrl },
      );
      const brand = await get<{ id: string }>("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant!.id);
      if (!brand) throw badRequest("Select a brand that belongs to this organization.");
      let job;
      try {
        job = await startCollectionImport({
          tenantId: req.tenant!.id,
          userId: req.user!.id,
          userEmail: req.user!.email,
          brandId: body.brandId,
          collectionUrl: body.collectionUrl,
          ip: clientIp(req),
        });
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "Could not read the collection.");
      }
      res.status(202).json({ job });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/import/csv-urls",
  requireAuth,
  requireTenant,
  requirePermission("assets.manage"),
  csvUpload.single("file"),
  async (req, res, next) => {
    try {
      if (!req.file) throw badRequest("Choose a CSV file with a column of page URLs.");
      const body = parse(z.object({ brandId: z.string().min(3) }), { brandId: req.body.brandId });
      const brand = await get<{ id: string }>("SELECT id FROM brands WHERE id = ? AND tenant_id = ?", body.brandId, req.tenant!.id);
      if (!brand) throw badRequest("Select a brand that belongs to this organization.");
      let job;
      try {
        job = startCsvUrlImport({
          tenantId: req.tenant!.id,
          userId: req.user!.id,
          userEmail: req.user!.email,
          brandId: body.brandId,
          csv: req.file.buffer.toString("utf8"),
          ip: clientIp(req),
        });
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "Could not read the CSV file.");
      }
      res.status(202).json({ job });
    } catch (error) {
      next(error);
    }
  },
);

router.get("/import/:jobId", requireAuth, requireTenant, requirePermission("assets.manage"), (req, res, next) => {
  const job = getImportJob(req.tenant!.id, String(req.params.jobId));
  if (!job) return next(notFound("Import not found."));
  res.json({ job });
});

router.get("/:id", requireAuth, requireTenant, requirePermission("assets.view"), async (req, res, next) => {
  try {
    const asset = await assetRow(req.tenant!.id, req.params.id);
    const versions = await all(
      `SELECT id, version, object_key, thumb_key, original_name, mime, size_bytes, checksum_sha256, created_at
       FROM asset_versions WHERE asset_id = ? AND tenant_id = ? ORDER BY version DESC`,
      req.params.id,
      req.tenant!.id,
    );
    const detections = await all(
      `SELECT m.id, m.score, m.priority, m.review_status, m.reviewed_at,
              sr.found_url, sr.domain, sr.page_title, sr.is_mock, sr.discovered_at,
              t.id AS takedown_request_id, t.status AS takedown_status
       FROM matches m JOIN scan_results sr ON sr.id = m.scan_result_id
       LEFT JOIN takedown_requests t ON t.match_id = m.id
       WHERE m.asset_id = ? AND m.tenant_id = ? ORDER BY m.score DESC LIMIT 25`,
      req.params.id,
      req.tenant!.id,
    );
    res.json({ asset, versions, detections });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id", requireAuth, requireTenant, requirePermission("assets.manage"), async (req, res, next) => {
  try {
    const existing = await assetRow(req.tenant!.id, req.params.id);
    const body = parse(
      metaSchema.partial().omit({ brandId: true }),
      req.body,
    );
    const before = {
      title: existing.title,
      collection: existing.collection,
      sku: existing.sku,
      rights_notes: existing.rights_notes,
    };
    await run(
      `UPDATE assets SET title = COALESCE(?, title), asset_type = COALESCE(?, asset_type), sku = COALESCE(?, sku),
        product_url = COALESCE(?, product_url),
        collection = COALESCE(?, collection), season = COALESCE(?, season), description = COALESCE(?, description),
        rights_notes = COALESCE(?, rights_notes), updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      body.title ?? null,
      body.assetType ?? null,
      body.sku || null,
      body.productUrl || null,
      body.collection || null,
      body.season || null,
      body.description || null,
      body.rightsNotes || null,
      nowIso(),
      req.params.id,
      req.tenant!.id,
    );
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "asset.updated",
      entityType: "asset",
      entityId: req.params.id,
      metadata: { before, changed: Object.keys(body) },
      ip: clientIp(req),
    });
    res.json({ asset: await assetRow(req.tenant!.id, req.params.id) });
  } catch (error) {
    next(error);
  }
});

router.post(
  "/:id/versions",
  requireAuth,
  requireTenant,
  requirePermission("assets.manage"),
  upload.single("file"),
  async (req, res, next) => {
    try {
      const asset = await get<{
        id: string;
        brand_id: string;
        title: string;
        current_version: number;
        object_key: string;
        thumb_key: string;
      }>(
        `SELECT a.id, a.brand_id, a.title, a.current_version, v.object_key, v.thumb_key
         FROM assets a JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
         WHERE a.id = ? AND a.tenant_id = ?`,
        req.params.id,
        req.tenant!.id,
      );
      if (!asset) throw notFound("Asset not found.");
      if (!req.file) throw badRequest("Choose a replacement image.");
      const inspected = await inspectImage(req.file.buffer);
      await assertStorage(req.tenant!.id, req.file.buffer.length);
      const features = await extractFeatures(req.file.buffer);
      const thumbnail = await makeThumbnail(req.file.buffer);
      const nextVersion = asset.current_version + 1;
      const ext = inspected.format === "jpeg" ? "jpg" : inspected.format;
      const objectKey = `tenants/${req.tenant!.id}/assets/${asset.id}/v${nextVersion}.${ext}`;
      const thumbKey = `tenants/${req.tenant!.id}/assets/${asset.id}/thumb-v${nextVersion}.webp`;
      await saveBuffer(objectKey, req.file.buffer);
      await saveBuffer(thumbKey, thumbnail);
      const checksum = sha256(req.file.buffer);
      const timestamp = nowIso();
      await tx(async () => {
        await run(
          `INSERT INTO asset_versions (id, asset_id, tenant_id, version, object_key, thumb_key, original_name,
             mime, size_bytes, checksum_sha256, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          newId("ver"),
          asset.id,
          req.tenant!.id,
          nextVersion,
          objectKey,
          thumbKey,
          req.file!.originalname.slice(0, 200),
          inspected.mime,
          req.file!.buffer.length,
          checksum,
          req.user!.id,
          timestamp,
        );
        await run(
          `UPDATE assets SET current_version = ?, width = ?, height = ?, dhash = ?, ahash = ?, avg_color = ?,
             status = 'ready', updated_at = ? WHERE id = ?`,
          nextVersion,
          inspected.width,
          inspected.height,
          features.dhash,
          features.ahash,
          colourFor(features),
          timestamp,
          asset.id,
        );
      });
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "asset.version.uploaded",
        entityType: "asset",
        entityId: asset.id,
        metadata: { version: nextVersion, sha256: checksum },
        ip: clientIp(req),
      });
      res.status(201).json({ asset: await assetRow(req.tenant!.id, asset.id) });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
