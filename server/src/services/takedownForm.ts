import { all, run } from "../db";
import { config } from "../config";
import { nowIso } from "../lib/crypto";
import { recordAudit } from "./audit";
import type { TakedownActor } from "./takedown";
import { ownershipEvidenceForRequest } from "./ownershipEvidence";

/**
 * Submits takedown requests to the owner's Google Form (Brand's Name, Brand's Product URL, URL-Need-To-Takedown,
 * Description). The outcome is stored on the request (form_status: submitted | failed | skipped).
 * Never throws: a failure is stored so it can be retried from the request page.
 */

interface FormRow {
  id: string;
  brand_name: string;
  brand_website: string | null;
  product_url: string | null;
  asset_description: string | null;
  asset_title: string;
  sku: string | null;
  found_url: string;
  score: number;
  created_at: string;
  is_mock: number;
  form_status: string | null;
}

export interface FormOutcome {
  submitted: number;
  failed: number;
  skipped: number;
}

export function takedownFormConfigured(): boolean {
  return config.takedownFormEnabled && config.enableOutboundFetch && Boolean(config.takedownFormId);
}

/** Imported assets keep their original page in the description as "Source: <url>". */
function sourceUrlFrom(description: string | null): string {
  const match = /Source:\s*(https?:\/\/\S+)/i.exec(description ?? "");
  return match ? match[1] : "";
}

async function setStatus(id: string, status: "submitted" | "failed" | "skipped", error: string | null): Promise<void> {
  const now = nowIso();
  await run(
    "UPDATE takedown_requests SET form_status = ?, form_submitted_at = ?, form_error = ?, updated_at = ? WHERE id = ?",
    status,
    status === "submitted" ? now : null,
    error ? error.slice(0, 500) : null,
    now,
    id,
  );
}

async function postToForm(row: FormRow, productUrl: string, ownershipStatement: string): Promise<void> {
  const entries = config.takedownFormEntries;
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
  const response = await fetch(`https://docs.google.com/forms/d/e/${config.takedownFormId}/formResponse`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `Google Form refused the submission (HTTP ${response.status}). In the form's Settings > Responses, turn off "Limit to 1 response" and any sign-in/organisation restriction, and make sure it is accepting responses.`,
    );
  }
  if (response.status !== 200) {
    throw new Error(`Google Form responded with HTTP ${response.status}.`);
  }
}

export async function submitTakedownForms(
  tenantId: string,
  requestIds: string[],
  actor: TakedownActor,
  options: { force?: boolean } = {},
): Promise<FormOutcome> {
  const outcome: FormOutcome = { submitted: 0, failed: 0, skipped: 0 };
  const ids = [...new Set(requestIds)];
  if (ids.length === 0 || !takedownFormConfigured()) return outcome;

  const rows = await all<FormRow>(
    `SELECT t.id, b.brand_name, b.website AS brand_website, a.product_url, a.description AS asset_description, a.title AS asset_title, a.sku,
            t.found_url, t.score, t.created_at, sr.is_mock, t.form_status
     FROM takedown_requests t
     JOIN matches m ON m.id = t.match_id
     JOIN assets a ON a.id = m.asset_id
     JOIN brands b ON b.id = t.brand_id
     JOIN scan_results sr ON sr.id = m.scan_result_id
     WHERE t.tenant_id = ? AND t.id IN (${ids.map(() => "?").join(",")})`,
    tenantId,
    ...ids,
  );

  for (const row of rows) {
    if (row.form_status === "submitted" && !options.force) continue; // never submit the same request twice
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
      const evidence = await ownershipEvidenceForRequest(tenantId, row.id);
      await postToForm(row, productUrl, evidence?.compact ?? "");
      await setStatus(row.id, "submitted", null);
      outcome.submitted += 1;
    } catch (error) {
      await setStatus(row.id, "failed", error instanceof Error ? error.message : "The form could not be submitted.");
      outcome.failed += 1;
    }
  }

  await recordAudit({
    tenantId,
    actor,
    action: "takedown.form.submitted",
    entityType: "takedown_request",
    entityId: ids[0],
    metadata: { ...outcome, requestIds: ids },
  });
  return outcome;
}
