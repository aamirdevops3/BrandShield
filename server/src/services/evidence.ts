import { all, get, run, tx } from "../db";
import { newId, nowIso, sha256, escapeHtml } from "../lib/crypto";
import { AppError, notFound } from "../lib/errors";
import { saveBuffer, readFile, fileExists } from "./storage";
import { fetchPublic } from "./safeFetch";
import { inspectImage } from "./images";
import { recordAudit, type AuditActor } from "./audit";
import { assertStorage } from "./usage";

interface MatchEvidenceRow {
  match_id: string;
  match_tenant_id: string;
  review_status: string;
  score: number;
  asset_id: string;
  asset_title: string;
  scan_result_id: string;
  found_url: string;
  domain: string;
  page_title: string | null;
  image_url: string | null;
  image_object_key: string | null;
  is_mock: number;
  scan_id: string;
  brand_id: string;
  brand_name: string;
}

async function loadMatch(tenantId: string, matchId: string): Promise<MatchEvidenceRow> {
  const row = await get<MatchEvidenceRow>(
    `SELECT m.id AS match_id, m.tenant_id AS match_tenant_id, m.review_status, m.score, m.asset_id,
            a.title AS asset_title, sr.id AS scan_result_id, sr.found_url, sr.domain, sr.page_title,
            sr.image_url, sr.image_object_key, sr.is_mock, sr.scan_id,
            b.id AS brand_id, b.brand_name
     FROM matches m
     JOIN assets a ON a.id = m.asset_id
     JOIN scan_results sr ON sr.id = m.scan_result_id
     JOIN brands b ON b.id = a.brand_id
     WHERE m.id = ? AND m.tenant_id = ?`,
    matchId,
    tenantId,
  );
  if (!row) throw notFound("Detection not found.");
  return row;
}

export interface EvidenceRow {
  id: string;
  tenant_id: string;
  match_id: string;
  type: string;
  object_key: string;
  attachment_key: string | null;
  checksum_sha256: string;
  attachment_checksum: string | null;
  captured_at: string;
  source_url: string;
  image_url: string | null;
  http_status: number | null;
  capture_method: string;
  metadata_json: string;
  limitations: string | null;
  created_by: string;
  created_at: string;
}

export async function captureEvidence(input: {
  tenantId: string;
  matchId: string;
  actor: AuditActor;
  ip?: string | null;
}): Promise<EvidenceRow> {
  const existing = await get<EvidenceRow>(
    "SELECT * FROM evidence_items WHERE tenant_id = ? AND match_id = ?",
    input.tenantId,
    input.matchId,
  );
  if (existing) return existing;

  const match = await loadMatch(input.tenantId, input.matchId);

  const evidenceId = newId("evd");
  const baseKey = `tenants/${input.tenantId}/evidence/${input.matchId}/${evidenceId}`;
  const capturedAt = nowIso();
  let objectKey = `${baseKey}.html`;
  let attachmentKey: string | null = null;
  let attachmentChecksum: string | null = null;
  let httpStatus: number | null = null;
  let method: string;
  let metadata: Record<string, unknown>;
  let limitations: string;
  let checksum: string;
  let snapshotHtml: string;

  if (match.is_mock) {
    let imageDataUri = "";
    if (match.image_object_key && (await fileExists(match.image_object_key))) {
      const imageBuffer = await readFile(match.image_object_key);
      attachmentKey = `${baseKey}-attachment.jpg`;
      await assertStorage(input.tenantId, imageBuffer.length);
      await saveBuffer(attachmentKey, imageBuffer);
      attachmentChecksum = sha256(imageBuffer);
      imageDataUri = `data:image/jpeg;base64,${imageBuffer.toString("base64")}`;
    }
    snapshotHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>MOCK EVIDENCE — ${escapeHtml(match.page_title ?? match.found_url)}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f4f1ea;color:#101c2c}header{background:#7c2d12;color:#fff;padding:16px 24px;font-weight:600}main{max-width:900px;margin:32px auto;background:#fff;padding:28px;border-radius:12px}img{max-width:100%;border:1px solid #ddd;border-radius:8px}.note{background:#fff7ed;border:1px solid #fdba74;padding:14px;border-radius:8px;margin-bottom:20px}code{background:#f1f5f9;padding:2px 5px;border-radius:4px}</style>
</head><body>
<header>MOCK EVIDENCE SNAPSHOT — NOT A REAL INTERNET CAPTURE</header>
<main>
  <div class="note"><strong>Simulated evidence.</strong> This page was generated locally from the mock discovery provider. It does not reproduce a real website and must never be represented as a real capture.</div>
  <h1>${escapeHtml(match.page_title ?? "Untitled mock page")}</h1>
  <p><strong>Reported page:</strong> <code>${escapeHtml(match.found_url)}</code></p>
  <p><strong>Found image reference:</strong> <code>${escapeHtml(match.image_url ?? "(mock object)")}</code></p>
  ${imageDataUri ? `<img src="${imageDataUri}" alt="Simulated repost of the protected asset">` : "<p>No image attachment was available.</p>"}
  <p><strong>Captured:</strong> ${escapeHtml(capturedAt)}</p>
  <p><strong>Related protected asset:</strong> ${escapeHtml(match.asset_title)}</p>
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
    await saveBuffer(objectKey, Buffer.from(snapshotHtml, "utf8"));
    checksum = sha256(snapshotHtml);
    await assertStorage(input.tenantId, Buffer.byteLength(snapshotHtml));
  } else {
    const page = await fetchPublic(match.found_url, {
      maxBytes: 3 * 1024 * 1024,
      accept: "text/html,application/xhtml+xml",
    });
    httpStatus = page.status;
    snapshotHtml = page.buffer.toString("utf8");
    await assertStorage(input.tenantId, page.buffer.length);
    await saveBuffer(objectKey, page.buffer);
    checksum = sha256(page.buffer);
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
        const image = await fetchPublic(match.image_url, {
          maxBytes: 12 * 1024 * 1024,
          accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
        });
        const inspected = await inspectImage(image.buffer);
        const extension = inspected.format === "jpeg" ? "jpg" : inspected.format;
        attachmentKey = `${baseKey}-attachment.${extension}`;
        await assertStorage(input.tenantId, image.buffer.length);
        await saveBuffer(attachmentKey, image.buffer);
        attachmentChecksum = sha256(image.buffer);
        metadata.imageContentType = image.contentType;
        metadata.imageBytes = image.buffer.length;
      } catch (error) {
        metadata.imageCaptureError = error instanceof Error ? error.message : "Image capture failed.";
      }
    }
  }

  const evidenceIdFinal = evidenceId;
  await tx(async () => {
    await run(
      `INSERT INTO evidence_items (id, tenant_id, match_id, type, object_key, attachment_key,
         checksum_sha256, attachment_checksum, captured_at, source_url, image_url, http_status,
         capture_method, metadata_json, limitations, created_by, created_at)
       VALUES (?, ?, ?, 'page_snapshot', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      evidenceIdFinal,
      input.tenantId,
      input.matchId,
      objectKey,
      attachmentKey,
      checksum,
      attachmentChecksum,
      capturedAt,
      match.found_url,
      match.image_url,
      httpStatus,
      method,
      JSON.stringify(metadata),
      limitations,
      input.actor.id,
      capturedAt,
    );
  });

  await recordAudit({
    tenantId: input.tenantId,
    actor: input.actor,
    action: match.is_mock ? "evidence.capture.mock" : "evidence.capture.http",
    entityType: "evidence_item",
    entityId: evidenceId,
    metadata: { matchId: input.matchId, sourceUrl: match.found_url, sha256: checksum, method },
    ip: input.ip ?? null,
  });

  return await get<EvidenceRow>("SELECT * FROM evidence_items WHERE id = ?", evidenceId) as EvidenceRow;
}

export async function listEvidence(tenantId: string, matchId: string): Promise<EvidenceRow[]> {
  return await all<EvidenceRow>(
    "SELECT * FROM evidence_items WHERE tenant_id = ? AND match_id = ? ORDER BY captured_at DESC",
    tenantId,
    matchId,
  );
}

export async function getEvidence(tenantId: string, id: string): Promise<EvidenceRow> {
  const row = await get<EvidenceRow>("SELECT * FROM evidence_items WHERE tenant_id = ? AND id = ?", tenantId, id);
  if (!row) throw notFound("Evidence item not found.");
  return row;
}

export async function evidencePageHtml(row: EvidenceRow): Promise<string> {
  try {
    return (await readFile(row.object_key)).toString("utf8");
  } catch {
    throw new AppError(404, "not_found", "Evidence snapshot file is missing from storage.");
  }
}
