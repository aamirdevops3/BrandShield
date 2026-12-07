"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_IMPORT_IMAGES = void 0;
exports.parseCsv = parseCsv;
exports.extractShopifyImages = extractShopifyImages;
exports.getImportJob = getImportJob;
exports.startShopifyImport = startShopifyImport;
exports.extractPageUrls = extractPageUrls;
exports.startCsvUrlImport = startCsvUrlImport;
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const audit_1 = require("./audit");
const usage_1 = require("./usage");
const images_1 = require("./images");
const storage_1 = require("./storage");
const safeFetch_1 = require("./safeFetch");
const cheerio_1 = require("cheerio");
const webDiscovery_1 = require("./webDiscovery");
/* ------------------------------- CSV parsing ------------------------------- */
/** Minimal RFC 4180 parser (quoted fields, escaped quotes, newlines inside quotes). */
function parseCsv(text) {
    const rows = [];
    let row = [];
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
                }
                else {
                    inQuotes = false;
                }
            }
            else {
                field += ch;
            }
        }
        else if (ch === '"') {
            inQuotes = true;
        }
        else if (ch === ",") {
            row.push(field);
            field = "";
        }
        else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && input[i + 1] === "\n")
                i += 1;
            row.push(field);
            field = "";
            if (row.some((cell) => cell.length > 0))
                rows.push(row);
            row = [];
        }
        else {
            field += ch;
        }
    }
    row.push(field);
    if (row.some((cell) => cell.length > 0))
        rows.push(row);
    return rows;
}
function stripHtml(html) {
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
function extractShopifyImages(csv, storeUrl) {
    const rows = parseCsv(csv);
    if (rows.length < 2)
        return [];
    const header = rows[0].map((cell) => cell.trim().toLowerCase());
    const col = (...names) => {
        for (const name of names) {
            const index = header.indexOf(name.toLowerCase());
            if (index >= 0)
                return index;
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
    const products = new Map();
    const images = [];
    const seen = new Set();
    for (const row of rows.slice(1)) {
        const handle = (row[iHandle] ?? "").trim();
        if (!handle)
            continue;
        const info = products.get(handle) ?? { title: "", type: "", body: "", sku: "", archived: false };
        if (iTitle >= 0 && row[iTitle]?.trim())
            info.title = row[iTitle].trim();
        if (iType >= 0 && row[iType]?.trim() && !info.type)
            info.type = row[iType].trim();
        if (iBody >= 0 && row[iBody]?.trim() && !info.body)
            info.body = stripHtml(row[iBody]);
        if (iSku >= 0 && row[iSku]?.trim() && !info.sku)
            info.sku = row[iSku].trim().replace(/^'/, "");
        if (iStatus >= 0 && row[iStatus]?.trim().toLowerCase() === "archived")
            info.archived = true;
        products.set(handle, info);
        const src = (row[iImage] ?? "").trim();
        if (!/^https?:\/\//i.test(src))
            continue;
        const dedupe = src.split("?")[0];
        if (seen.has(dedupe))
            continue;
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
        const info = products.get(image.handle);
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
const jobs = new Map();
function getImportJob(tenantId, jobId) {
    const job = jobs.get(jobId);
    return job && job.tenantId === tenantId ? job : undefined;
}
function pruneJobs() {
    if (jobs.size < 25)
        return;
    const finished = [...jobs.values()].filter((job) => job.status !== "running").sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    for (const job of finished.slice(0, jobs.size - 20))
        jobs.delete(job.id);
}
exports.MAX_IMPORT_IMAGES = 1000;
function startShopifyImport(input) {
    const images = extractShopifyImages(input.csv, input.storeUrl);
    if (images.length === 0) {
        throw new Error("No product images were found in this file. Export products from Shopify (Products → Export → All products, CSV).");
    }
    pruneJobs();
    const capped = images.slice(0, exports.MAX_IMPORT_IMAGES);
    const job = {
        id: (0, crypto_1.newId)("imp"),
        tenantId: input.tenantId,
        status: "running",
        total: capped.length,
        processed: 0,
        imported: 0,
        skippedExisting: 0,
        failed: 0,
        errors: [],
        startedAt: (0, crypto_1.nowIso)(),
        finishedAt: null,
        message: images.length > capped.length
            ? `Importing the first ${capped.length} of ${images.length} images (limit per import).`
            : `Importing ${capped.length} images…`,
    };
    jobs.set(job.id, job);
    void runImport(job, capped, input);
    return job;
}
async function importOne(job, image, input) {
    const originalName = `${image.origin === "csv-url" ? "csvurl" : "shopify"}:${image.imageUrl}`.slice(0, 200);
    if (await (0, db_1.get)("SELECT 1 AS x FROM asset_versions WHERE tenant_id = ? AND original_name = ?", input.tenantId, originalName)) {
        job.skippedExisting += 1;
        return;
    }
    const fetched = await (0, safeFetch_1.fetchPublic)(image.imageUrl, {
        maxBytes: images_1.MAX_IMAGE_BYTES,
        timeoutMs: 20_000,
        accept: "image/webp,image/jpeg,image/png,image/*;q=0.8",
    });
    if (fetched.status >= 400)
        throw new Error(`HTTP ${fetched.status}`);
    const checksum = (0, crypto_1.sha256)(fetched.buffer);
    if (await (0, db_1.get)("SELECT 1 AS x FROM asset_versions WHERE tenant_id = ? AND checksum_sha256 = ?", input.tenantId, checksum)) {
        job.skippedExisting += 1;
        return;
    }
    const inspected = await (0, images_1.inspectImage)(fetched.buffer);
    await (0, usage_1.assertCanAddAsset)(input.tenantId, fetched.buffer.length);
    const features = await (0, images_1.extractFeatures)(fetched.buffer);
    const thumbnail = await (0, images_1.makeThumbnail)(fetched.buffer);
    const assetId = (0, crypto_1.newId)("ast");
    const ext = inspected.format === "jpeg" ? "jpg" : inspected.format;
    const objectKey = `tenants/${input.tenantId}/assets/${assetId}/v1.${ext}`;
    const thumbKey = `tenants/${input.tenantId}/assets/${assetId}/thumb-v1.webp`;
    await (0, storage_1.saveBuffer)(objectKey, fetched.buffer);
    await (0, storage_1.saveBuffer)(thumbKey, thumbnail);
    const timestamp = (0, crypto_1.nowIso)();
    const description = [image.description, image.alt ? `Image: ${image.alt}` : "", `Source: ${image.pageUrl}`]
        .filter(Boolean)
        .join("\n")
        .slice(0, 2000);
    await (0, db_1.tx)(async () => {
        await (0, db_1.run)(`INSERT INTO assets (id, tenant_id, brand_id, asset_type, title, sku, collection, season, description,
         rights_notes, status, current_version, width, height, dhash, ahash, avg_color, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'product_photo', ?, ?, ?, NULL, ?, ?, 'ready', 1, ?, ?, ?, ?, ?, ?, ?, ?)`, assetId, input.tenantId, input.brandId, image.title, image.sku || null, image.collection || null, description, image.origin === "csv-url"
            ? "Imported from a product page URL list (first photo on the page)."
            : "Imported from the brand's Shopify product export.", inspected.width, inspected.height, features.dhash, features.ahash, (0, images_1.colourFor)(features), input.userId, timestamp, timestamp);
        await (0, db_1.run)(`INSERT INTO asset_versions (id, asset_id, tenant_id, version, object_key, thumb_key, original_name,
         mime, size_bytes, checksum_sha256, uploaded_by, created_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`, (0, crypto_1.newId)("ver"), assetId, input.tenantId, objectKey, thumbKey, originalName, inspected.mime, fetched.buffer.length, checksum, input.userId, timestamp);
    });
    job.imported += 1;
}
async function runImport(job, items, input, 
/** For page-URL imports: turn a page URL into candidate images (first one wins, others are fallbacks). */
resolve) {
    const queue = [...items];
    const worker = async () => {
        for (;;) {
            const item = queue.shift();
            if (!item)
                return;
            const label = typeof item === "string" ? item : item.title;
            try {
                if (typeof item === "string") {
                    const options = await resolve(item);
                    if (options === null) {
                        job.skippedExisting += 1; // duplicate page: already in the library
                        continue;
                    }
                    let lastError = new Error("No importable photo found");
                    let done = false;
                    for (const image of options) {
                        try {
                            await importOne(job, image, input); // returns normally on import or skip
                            done = true;
                            break;
                        }
                        catch (error) {
                            lastError = error;
                        }
                    }
                    if (!done)
                        throw lastError;
                }
                else {
                    await importOne(job, item, input);
                }
            }
            catch (error) {
                job.failed += 1;
                if (job.errors.length < 20) {
                    job.errors.push(`${label}: ${error instanceof Error ? error.message.slice(0, 140) : "failed"}`);
                }
            }
            finally {
                job.processed += 1;
            }
        }
    };
    try {
        await Promise.all([worker(), worker(), worker(), worker()]);
        job.status = "completed";
        job.message = `Imported ${job.imported} new asset${job.imported === 1 ? "" : "s"}; ${job.skippedExisting} already in the library; ${job.failed} failed.`;
    }
    catch (error) {
        job.status = "failed";
        job.message = error instanceof Error ? error.message : "Import failed.";
    }
    finally {
        job.finishedAt = (0, crypto_1.nowIso)();
        await (0, audit_1.recordAudit)({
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
function extractPageUrls(csv) {
    const rows = parseCsv(csv);
    if (rows.length === 0)
        return [];
    const isUrl = (cell) => /^https?:\/\//i.test((cell ?? "").trim());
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
    if (index < 0)
        return [];
    const seen = new Set();
    const urls = [];
    for (const row of body) {
        const value = (row[index] ?? "").trim();
        if (!isUrl(value) || seen.has(value))
            continue;
        seen.add(value);
        urls.push(value);
    }
    return urls;
}
function titleFromPage(html, pageUrl) {
    const $ = (0, cheerio_1.load)(html);
    const raw = $('meta[property="og:title"]').attr("content") ||
        $("title").first().text() ||
        decodeURIComponent(new URL(pageUrl).pathname.split("/").filter(Boolean).pop() ?? "").replace(/[-_]+/g, " ");
    return raw.replace(/\s+/g, " ").trim().slice(0, 160) || pageUrl.slice(0, 160);
}
function startCsvUrlImport(input) {
    const urls = extractPageUrls(input.csv);
    if (urls.length === 0) {
        throw new Error("No web addresses were found. Add a column of full page URLs (starting with http:// or https://).");
    }
    pruneJobs();
    // No cap on the number of URLs: the file size limit (25 MB) is the only bound.
    const job = {
        id: (0, crypto_1.newId)("imp"),
        tenantId: input.tenantId,
        status: "running",
        total: urls.length,
        processed: 0,
        imported: 0,
        skippedExisting: 0,
        failed: 0,
        errors: [],
        startedAt: (0, crypto_1.nowIso)(),
        finishedAt: null,
        source: "csv-url",
        message: `Importing the first photo from ${urls.length} page${urls.length === 1 ? "" : "s"}…`,
    };
    jobs.set(job.id, job);
    void runImport(job, urls, input, async (pageUrl) => {
        // Duplicate: this page was already imported earlier (or earlier in this run) – skip without fetching it.
        const sourceLine = `Source: ${pageUrl}`;
        if (await (0, db_1.get)("SELECT 1 AS x FROM assets WHERE tenant_id = ? AND brand_id = ? AND instr(description, ?) > 0 LIMIT 1", input.tenantId, input.brandId, sourceLine)) {
            return null;
        }
        const page = await (0, safeFetch_1.fetchPublic)(pageUrl, { maxBytes: 3 * 1024 * 1024, timeoutMs: 20_000 });
        if (page.status >= 400)
            throw new Error(`Page returned HTTP ${page.status}`);
        const html = page.buffer.toString("utf8");
        const candidates = (0, webDiscovery_1.extractImageCandidates)(html, page.finalUrl, 3);
        if (candidates.length === 0)
            throw new Error("No photo found on the page");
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
            origin: "csv-url",
        }));
    });
    return job;
}
//# sourceMappingURL=shopifyImport.js.map