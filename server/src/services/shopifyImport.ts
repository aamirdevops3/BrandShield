import { get, run, tx } from "../db";
import { newId, nowIso, sha256 } from "../lib/crypto";
import { recordAudit } from "./audit";
import { assertCanAddAsset } from "./usage";
import { colourFor, extractFeatures, inspectImage, makeThumbnail, MAX_IMAGE_BYTES } from "./images";
import { saveBuffer } from "./storage";
import { fetchPublic } from "./safeFetch";
import { load } from "cheerio";
import { extractImageCandidates } from "./webDiscovery";

/* ------------------------------- CSV parsing ------------------------------- */

/** Minimal RFC 4180 parser (quoted fields, escaped quotes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const input = text.replace(/^﻿/, "");
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

export interface ShopifyImage {
  handle: string;
  title: string;
  imageUrl: string;
  position: number;
  alt: string;
  sku: string;
  collection: string;
  description: string;
  pageUrl: string;
  /** Where the image came from; defaults to the Shopify export. */
  origin?: "shopify" | "csv-url";
  /** When the image is already in the library, update its collection label to this image's collection. */
  retag?: boolean;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turn a Shopify "Products > Export" CSV into one entry per product image.
 * Product rows carry Title/Type/Body; extra images and variants only repeat the Handle.
 */
export function extractShopifyImages(csv: string, storeUrl: string): ShopifyImage[] {
  const rows = parseCsv(csv);
  if (rows.length < 2) return [];
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const col = (...names: string[]): number => {
    for (const name of names) {
      const index = header.indexOf(name.toLowerCase());
      if (index >= 0) return index;
    }
    return -1;
  };
  const iHandle = col("handle");
  const iTitle = col("title");
  const iBody = col("body (html)");
  const iType = col("type", "product category");
  const iSku = col("variant sku");
  const iImage = col("image src");
  const iPos = col("image position");
  const iAlt = col("image alt text");
  const iStatus = col("status");
  if (iHandle < 0 || iImage < 0) {
    throw new Error('This does not look like a Shopify product export: the "Handle" and "Image Src" columns are missing.');
  }
  const base = storeUrl.replace(/\/+$/, "");
  const products = new Map<string, { title: string; type: string; body: string; sku: string; archived: boolean }>();
  const images: ShopifyImage[] = [];
  const seen = new Set<string>();

  for (const row of rows.slice(1)) {
    const handle = (row[iHandle] ?? "").trim();
    if (!handle) continue;
    const info = products.get(handle) ?? { title: "", type: "", body: "", sku: "", archived: false };
    if (iTitle >= 0 && row[iTitle]?.trim()) info.title = row[iTitle].trim();
    if (iType >= 0 && row[iType]?.trim() && !info.type) info.type = row[iType].trim();
    if (iBody >= 0 && row[iBody]?.trim() && !info.body) info.body = stripHtml(row[iBody]);
    if (iSku >= 0 && row[iSku]?.trim() && !info.sku) info.sku = row[iSku].trim().replace(/^'/, "");
    if (iStatus >= 0 && row[iStatus]?.trim().toLowerCase() === "archived") info.archived = true;
    products.set(handle, info);

    const src = (row[iImage] ?? "").trim();
    if (!/^https?:\/\//i.test(src)) continue;
    const dedupe = src.split("?")[0];
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    images.push({
      handle,
      title: "",
      imageUrl: src,
      position: Number.parseInt(row[iPos] ?? "", 10) || images.filter((image) => image.handle === handle).length + 1,
      alt: (iAlt >= 0 ? row[iAlt] : "")?.trim() ?? "",
      sku: "",
      collection: "",
      description: "",
      pageUrl: `${base}/products/${handle}`,
    });
  }
  return images
    .filter((image) => !products.get(image.handle)?.archived)
    .map((image) => {
      const info = products.get(image.handle)!;
      const name = info.title || image.handle;
      return {
        ...image,
        title: (image.position > 1 ? `${name} (image ${image.position})` : name).slice(0, 160),
        sku: info.sku,
        collection: info.type.slice(0, 120),
        description: info.body.slice(0, 1500),
      };
    });
}

/* ---------------------------------- jobs ---------------------------------- */

export interface ImportJob {
  id: string;
  tenantId: string;
  status: "running" | "completed" | "failed";
  total: number;
  processed: number;
  imported: number;
  skippedExisting: number;
  failed: number;
  errors: string[];
  startedAt: string;
  finishedAt: string | null;
  message: string;
  source?: "shopify" | "csv-url";
}

const jobs = new Map<string, ImportJob>();

export function getImportJob(tenantId: string, jobId: string): ImportJob | undefined {
  const job = jobs.get(jobId);
  return job && job.tenantId === tenantId ? job : undefined;
}

function pruneJobs(): void {
  if (jobs.size < 25) return;
  const finished = [...jobs.values()].filter((job) => job.status !== "running").sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const job of finished.slice(0, jobs.size - 20)) jobs.delete(job.id);
}

export const MAX_IMPORT_IMAGES = 1000;

/* --------------------------- public collection import --------------------------- */

interface CollectionProduct {
  handle?: string;
  title?: string;
  body_html?: string;
  product_type?: string;
  variants?: { sku?: string }[];
  images?: { src?: string; position?: number; alt?: string | null }[];
}

/** Parse a Shopify collection URL into its origin and handle, e.g. https://x.com/collections/best-sellers. */
export function parseCollectionUrl(raw: string): { origin: string; handle: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Enter the full collection address, e.g. https://www.example.com/collections/best-sellers");
  }
  const match = url.pathname.match(/\/collections\/([^/]+)/i);
  if (!/^https?:$/.test(url.protocol) || !match) {
    throw new Error("That does not look like a Shopify collection address (it should contain /collections/<name>).");
  }
  return { origin: url.origin, handle: decodeURIComponent(match[1]) };
}

/** Read every product image from a public Shopify collection via its products.json feed. */
export async function fetchCollectionImages(collectionUrl: string): Promise<ShopifyImage[]> {
  const { origin, handle } = parseCollectionUrl(collectionUrl);
  const collectionLabel = handle
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .slice(0, 120); // "best-sellers" -> "Best Sellers"
  const images: ShopifyImage[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= 20; page += 1) {
    const feed = await fetchPublic(`${origin}/collections/${encodeURIComponent(handle)}/products.json?limit=250&page=${page}`, {
      maxBytes: 8 * 1024 * 1024,
      timeoutMs: 25_000,
      accept: "application/json",
    });
    if (feed.status === 404) throw new Error("Collection not found. Check the address and that the collection is published.");
    if (feed.status >= 400) throw new Error(`The store returned HTTP ${feed.status} for this collection.`);
    let products: CollectionProduct[];
    try {
      products = (JSON.parse(feed.buffer.toString("utf8")) as { products?: CollectionProduct[] }).products ?? [];
    } catch {
      throw new Error("The store did not return a Shopify product feed for this collection.");
    }
    if (products.length === 0) break;
    for (const product of products) {
      if (!product.handle) continue;
      const name = (product.title || product.handle).trim();
      const sku = (product.variants ?? []).map((variant) => variant.sku?.trim()).find(Boolean) ?? "";
      const description = stripHtml(product.body_html ?? "").slice(0, 1500);
      for (const [index, image] of (product.images ?? []).entries()) {
        const src = (image.src ?? "").trim();
        if (!/^https?:\/\//i.test(src)) continue;
        const dedupe = src.split("?")[0];
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        const position = image.position || index + 1;
        images.push({
          handle: product.handle,
          title: (position > 1 ? `${name} (image ${position})` : name).slice(0, 160),
          imageUrl: src,
          position,
          alt: (image.alt ?? "").trim(),
          sku,
          collection: collectionLabel,
          description,
          pageUrl: `${origin}/products/${product.handle}`,
          retag: true,
        });
      }
    }
    if (products.length < 250) break;
  }
  return images;
}

export async function startCollectionImport(input: {
  tenantId: string;
  userId: string;
  userEmail: string;
  brandId: string;
  collectionUrl: string;
  ip?: string | null;
}): Promise<ImportJob> {
  const images = await fetchCollectionImages(input.collectionUrl);
  if (images.length === 0) throw new Error("No product images were found in this collection.");
  return startImageImport(images, input);
}

export function startShopifyImport(input: {
  tenantId: string;
  userId: string;
  userEmail: string;
  brandId: string;
  csv: string;
  storeUrl: string;
  ip?: string | null;
}): ImportJob {
  const images = extractShopifyImages(input.csv, input.storeUrl);
  if (images.length === 0) {
    throw new Error("No product images were found in this file. Export products from Shopify (Products → Export → All products, CSV).");
  }
  return startImageImport(images, input);
}

function startImageImport(
  images: ShopifyImage[],
  input: { tenantId: string; userId: string; userEmail: string; brandId: string; ip?: string | null },
): ImportJob {
  pruneJobs();
  const capped = images.slice(0, MAX_IMPORT_IMAGES);
  const job: ImportJob = {
    id: newId("imp"),
    tenantId: input.tenantId,
    status: "running",
    total: capped.length,
    processed: 0,
    imported: 0,
    skippedExisting: 0,
    failed: 0,
    errors: [],
    startedAt: nowIso(),
    finishedAt: null,
    message:
      images.length > capped.length
        ? `Importing the first ${capped.length} of ${images.length} images (limit per import).`
        : `Importing ${capped.length} images…`,
  };
  jobs.set(job.id, job);
  void runImport(job, capped, input);
  return job;
}

async function importOne(job: ImportJob, image: ShopifyImage, input: { tenantId: string; userId: string; userEmail: string; brandId: string; ip?: string | null }): Promise<void> {
  const originalName = `${image.origin === "csv-url" ? "csvurl" : "shopify"}:${image.imageUrl}`.slice(0, 200);
  const existing = await get<{ asset_id: string }>(
    "SELECT asset_id FROM asset_versions WHERE tenant_id = ? AND original_name = ?",
    input.tenantId,
    originalName,
  );
  if (existing) {
    if (image.retag && image.collection) {
      await run("UPDATE assets SET collection = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", image.collection, nowIso(), existing.asset_id, input.tenantId);
    }
    job.skippedExisting += 1;
    return;
  }
  const fetched = await fetchPublic(image.imageUrl, {
    maxBytes: MAX_IMAGE_BYTES,
    timeoutMs: 20_000,
    accept: "image/webp,image/jpeg,image/png,image/*;q=0.8",
  });
  if (fetched.status >= 400) throw new Error(`HTTP ${fetched.status}`);
  const checksum = sha256(fetched.buffer);
  if (await get("SELECT 1 AS x FROM asset_versions WHERE tenant_id = ? AND checksum_sha256 = ?", input.tenantId, checksum)) {
    job.skippedExisting += 1;
    return;
  }
  const inspected = await inspectImage(fetched.buffer);
  await assertCanAddAsset(input.tenantId, fetched.buffer.length);
  const features = await extractFeatures(fetched.buffer);
  const thumbnail = await makeThumbnail(fetched.buffer);
  const assetId = newId("ast");
  const ext = inspected.format === "jpeg" ? "jpg" : inspected.format;
  const objectKey = `tenants/${input.tenantId}/assets/${assetId}/v1.${ext}`;
  const thumbKey = `tenants/${input.tenantId}/assets/${assetId}/thumb-v1.webp`;
  await saveBuffer(objectKey, fetched.buffer);
  await saveBuffer(thumbKey, thumbnail);
  const timestamp = nowIso();
  const description = [image.description, image.alt ? `Image: ${image.alt}` : "", `Source: ${image.pageUrl}`]
    .filter(Boolean)
    .join("\n")
    .slice(0, 2000);
  await tx(async () => {
    await run(
      `INSERT INTO assets (id, tenant_id, brand_id, asset_type, title, sku, collection, season, description,
         rights_notes, status, current_version, width, height, dhash, ahash, avg_color, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'product_photo', ?, ?, ?, NULL, ?, ?, 'ready', 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
      assetId,
      input.tenantId,
      input.brandId,
      image.title,
      image.sku || null,
      image.collection || null,
      description,
      image.origin === "csv-url"
        ? "Imported from a product page URL list (first photo on the page)."
        : "Imported from the brand's Shopify product export.",
      inspected.width,
      inspected.height,
      features.dhash,
      features.ahash,
      colourFor(features),
      input.userId,
      timestamp,
      timestamp,
    );
    await run(
      `INSERT INTO asset_versions (id, asset_id, tenant_id, version, object_key, thumb_key, original_name,
         mime, size_bytes, checksum_sha256, uploaded_by, created_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId("ver"),
      assetId,
      input.tenantId,
      objectKey,
      thumbKey,
      originalName,
      inspected.mime,
      fetched.buffer.length,
      checksum,
      input.userId,
      timestamp,
    );
  });
  job.imported += 1;
}

async function runImport(
  job: ImportJob,
  items: (ShopifyImage | string)[],
  input: { tenantId: string; userId: string; userEmail: string; brandId: string; ip?: string | null },
  /** For page-URL imports: turn a page URL into candidate images (first one wins, others are fallbacks). */
  resolve?: (pageUrl: string) => Promise<ShopifyImage[] | null>,
): Promise<void> {
  const queue = [...items];
  const worker = async (): Promise<void> => {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      const label = typeof item === "string" ? item : item.title;
      try {
        if (typeof item === "string") {
          const options = await resolve!(item);
          if (options === null) {
            job.skippedExisting += 1; // duplicate page: already in the library
            continue;
          }
          let lastError: unknown = new Error("No importable photo found");
          let done = false;
          for (const image of options) {
            try {
              await importOne(job, image, input); // returns normally on import or skip
              done = true;
              break;
            } catch (error) {
              lastError = error;
            }
          }
          if (!done) throw lastError;
        } else {
          await importOne(job, item, input);
        }
      } catch (error) {
        job.failed += 1;
        if (job.errors.length < 20) {
          job.errors.push(`${label}: ${error instanceof Error ? error.message.slice(0, 140) : "failed"}`);
        }
      } finally {
        job.processed += 1;
      }
    }
  };
  try {
    await Promise.all([worker(), worker(), worker(), worker()]);
    job.status = "completed";
    job.message = `Imported ${job.imported} new asset${job.imported === 1 ? "" : "s"}; ${job.skippedExisting} already in the library; ${job.failed} failed.`;
  } catch (error) {
    job.status = "failed";
    job.message = error instanceof Error ? error.message : "Import failed.";
  } finally {
    job.finishedAt = nowIso();
    await recordAudit({
      tenantId: input.tenantId,
      actor: { id: input.userId, email: input.userEmail },
      action: job.source === "csv-url" ? "asset.import.csv_urls" : "asset.import.shopify",
      entityType: "brand",
      entityId: input.brandId,
      metadata: { total: job.total, imported: job.imported, skippedExisting: job.skippedExisting, failed: job.failed },
      ip: input.ip ?? undefined,
    });
  }
}

/* --------------------------- CSV of page URLs import --------------------------- */

const URL_HEADERS = ["url", "urls", "link", "links", "page url", "product url", "product link", "page", "href", "website"];

/** Pull page URLs out of a CSV: prefer a URL-like header, else the column with the most http(s) cells. */
export function extractPageUrls(csv: string): string[] {
  const rows = parseCsv(csv);
  if (rows.length === 0) return [];
  const isUrl = (cell: string | undefined) => /^https?:\/\//i.test((cell ?? "").trim());
  const hasHeader = !rows[0].some(isUrl);
  const body = hasHeader ? rows.slice(1) : rows;
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  let index = hasHeader ? header.findIndex((name) => URL_HEADERS.includes(name)) : -1;
  if (index < 0 || !body.some((row) => isUrl(row[index]))) {
    let best = -1;
    let bestCount = 0;
    const width = Math.max(...rows.map((row) => row.length));
    for (let c = 0; c < width; c += 1) {
      const count = body.filter((row) => isUrl(row[c])).length;
      if (count > bestCount) {
        best = c;
        bestCount = count;
      }
    }
    index = best;
  }
  if (index < 0) return [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const row of body) {
    const value = (row[index] ?? "").trim();
    if (!isUrl(value) || seen.has(value)) continue;
    seen.add(value);
    urls.push(value);
  }
  return urls;
}

function titleFromPage(html: string, pageUrl: string): string {
  const $ = load(html);
  const raw =
    $('meta[property="og:title"]').attr("content") ||
    $("title").first().text() ||
    decodeURIComponent(new URL(pageUrl).pathname.split("/").filter(Boolean).pop() ?? "").replace(/[-_]+/g, " ");
  return raw.replace(/\s+/g, " ").trim().slice(0, 160) || pageUrl.slice(0, 160);
}

export function startCsvUrlImport(input: {
  tenantId: string;
  userId: string;
  userEmail: string;
  brandId: string;
  csv: string;
  ip?: string | null;
}): ImportJob {
  const urls = extractPageUrls(input.csv);
  if (urls.length === 0) {
    throw new Error("No web addresses were found. Add a column of full page URLs (starting with http:// or https://).");
  }
  pruneJobs();
  // No cap on the number of URLs: the file size limit (25 MB) is the only bound.
  const job: ImportJob = {
    id: newId("imp"),
    tenantId: input.tenantId,
    status: "running",
    total: urls.length,
    processed: 0,
    imported: 0,
    skippedExisting: 0,
    failed: 0,
    errors: [],
    startedAt: nowIso(),
    finishedAt: null,
    source: "csv-url",
    message: `Importing the first photo from ${urls.length} page${urls.length === 1 ? "" : "s"}…`,
  };
  jobs.set(job.id, job);
  void runImport(job, urls, input, async (pageUrl) => {
    // Duplicate: this page was already imported earlier (or earlier in this run) – skip without fetching it.
    const sourceLine = `Source: ${pageUrl}`;
    if (
      await get(
        "SELECT 1 AS x FROM assets WHERE tenant_id = ? AND brand_id = ? AND instr(description, ?) > 0 LIMIT 1",
        input.tenantId,
        input.brandId,
        sourceLine,
      )
    ) {
      return null;
    }
    const page = await fetchPublic(pageUrl, { maxBytes: 3 * 1024 * 1024, timeoutMs: 20_000 });
    if (page.status >= 400) throw new Error(`Page returned HTTP ${page.status}`);
    const html = page.buffer.toString("utf8");
    const candidates = extractImageCandidates(html, page.finalUrl, 3);
    if (candidates.length === 0) throw new Error("No photo found on the page");
    const title = titleFromPage(html, page.finalUrl);
    return candidates.map((candidate) => ({
      handle: "",
      title,
      imageUrl: candidate.url,
      position: 1,
      alt: "",
      sku: "",
      collection: "",
      description: "",
      pageUrl, // the URL exactly as listed in the CSV, so re-imports can recognise it
      origin: "csv-url" as const,
    }));
  });
  return job;
}
