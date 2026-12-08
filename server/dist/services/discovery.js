"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assetsForScan = assetsForScan;
exports.recoverInterruptedScans = recoverInterruptedScans;
exports.createAndRunScan = createAndRunScan;
exports.scheduleNext = scheduleNext;
const config_1 = require("../config");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const ownDomains_1 = require("../lib/ownDomains");
const structural_1 = require("../lib/structural");
const perceptual_1 = require("../lib/perceptual");
const images_1 = require("./images");
const storage_1 = require("./storage");
const usage_1 = require("./usage");
const notifications_1 = require("./notifications");
const audit_1 = require("./audit");
const takedown_1 = require("./takedown");
const safeFetch_1 = require("./safeFetch");
const webDiscovery_1 = require("./webDiscovery");
const searchConfig_1 = require("./searchConfig");
const MOCK_DOMAINS = [
    "mock-market.example",
    "repost-hub.example",
    "outlet-clone.example",
    "social-pin.example",
    "print-on-demand.example",
];
async function assetsForScan(tenantId, brandId) {
    return await (0, db_1.all)(`SELECT a.id, a.brand_id, a.title, a.asset_type, a.sku, a.collection, a.dhash, a.ahash, a.avg_color,
            a.width, a.height, v.object_key, v.thumb_key, v.original_name
     FROM assets a
     JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
     WHERE a.tenant_id = ? AND a.brand_id = ? AND a.status = 'ready'
     ORDER BY a.created_at ASC`, tenantId, brandId);
}
async function tenantThresholds(tenantId) {
    const row = await (0, db_1.get)("SELECT settings_json FROM tenants WHERE id = ?", tenantId);
    let settings = {};
    try {
        settings = JSON.parse(row?.settings_json ?? "{}");
    }
    catch {
        settings = {};
    }
    return {
        high: settings.matchThresholdHigh ?? perceptual_1.DEFAULT_THRESHOLDS.high,
        medium: settings.matchThresholdMedium ?? perceptual_1.DEFAULT_THRESHOLDS.medium,
    };
}
function titleCaseDomain(domain) {
    return domain
        .replace(".example", "")
        .split(/[.-]/)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
}
async function mockDiscovery(tenantId, scanId, assets) {
    const items = [];
    const suffixes = ["sale", "new-drop", "bestseller", "limited", "restock"];
    for (const [assetIndex, asset] of assets.slice(0, 4).entries()) {
        const variants = assetIndex === 0 ? 2 : 1;
        for (let v = 0; v < variants; v += 1) {
            const seed = assetIndex * 3 + v;
            const domain = MOCK_DOMAINS[(assetIndex + v) % MOCK_DOMAINS.length];
            const slug = `${(0, crypto_1.slugify)(asset.title)}-${suffixes[seed % suffixes.length]}`;
            const buffer = await (0, images_1.makeVariant)(await (0, storage_1.readFile)(asset.object_key), seed);
            const key = `tenants/${tenantId}/scans/${scanId}/mock-${asset.id}-${v}.jpg`;
            await (0, storage_1.saveBuffer)(key, buffer);
            const features = await (0, images_1.extractFeatures)(buffer);
            items.push({
                foundUrl: `https://${domain}/p/${slug}-${seed + 1}`,
                domain,
                pageTitle: `${titleCaseDomain(domain)} — ${asset.title} (${suffixes[seed % suffixes.length]})`,
                imageUrl: `https://cdn.${domain}/images/${scanId}-${seed + 1}.jpg`,
                imageObjectKey: key,
                isMock: true,
                providerRef: `mock:${scanId}:${seed}`,
                raw: { provider: "mock", note: "Simulated result generated locally. Not a real web page." },
                features,
            });
        }
    }
    if (assets.length > 0) {
        const buffer = await (0, images_1.generateAbstractImage)(scanId.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0));
        const key = `tenants/${tenantId}/scans/${scanId}/mock-unrelated.jpg`;
        await (0, storage_1.saveBuffer)(key, buffer);
        const features = await (0, images_1.extractFeatures)(buffer);
        items.push({
            foundUrl: "https://unrelated-samples.example/gallery/abstract-study-1",
            domain: "unrelated-samples.example",
            pageTitle: "Abstract study — unrelated sample (simulated control item)",
            imageUrl: `https://cdn.unrelated-samples.example/${scanId}-control.jpg`,
            imageObjectKey: key,
            isMock: true,
            providerRef: `mock:${scanId}:control`,
            raw: {
                provider: "mock",
                note: "Deliberate dissimilar control used to exercise false-positive handling.",
            },
            features,
        });
    }
    return items;
}
function extractHtmlTitle(html) {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!match)
        return null;
    return match[1].replace(/\s+/g, " ").trim().slice(0, 240);
}
async function manualDiscovery(tenantId, scanId, pageUrl, imageUrl) {
    const page = await (0, safeFetch_1.fetchPublic)(pageUrl, { maxBytes: 2 * 1024 * 1024, accept: "text/html,application/xhtml+xml" });
    if (page.status >= 400) {
        throw new errors_1.AppError(502, "provider_unavailable", `The page returned HTTP ${page.status}.`);
    }
    const image = await (0, safeFetch_1.fetchPublic)(imageUrl, {
        maxBytes: 10 * 1024 * 1024,
        accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
    });
    if (image.status >= 400) {
        throw new errors_1.AppError(502, "provider_unavailable", `The image returned HTTP ${image.status}.`);
    }
    const inspected = await (0, images_1.inspectImage)(image.buffer);
    const features = await (0, images_1.extractFeatures)(image.buffer);
    await (0, usage_1.assertStorage)(tenantId, image.buffer.length);
    const extension = inspected.format === "jpeg" ? "jpg" : inspected.format;
    const key = `tenants/${tenantId}/scans/${scanId}/manual-source.${extension}`;
    await (0, storage_1.saveBuffer)(key, image.buffer);
    const finalPage = new URL(page.finalUrl);
    return [
        {
            foundUrl: page.finalUrl,
            domain: finalPage.hostname,
            pageTitle: extractHtmlTitle(page.buffer.toString("utf8")) ?? finalPage.hostname,
            imageUrl: image.finalUrl,
            imageObjectKey: key,
            isMock: false,
            providerRef: `manual:${scanId}`,
            raw: {
                provider: "manual",
                pageStatus: page.status,
                imageStatus: image.status,
                pageContentType: page.contentType,
                imageContentType: image.contentType,
                note: "User-supplied public URL inspected once; no crawling or search coverage.",
            },
            features,
        },
    ];
}
async function recoverInterruptedScans() {
    const result = await (0, db_1.run)(`UPDATE scans SET status = 'failed', finished_at = ?, coverage_note = ?, error = ?
     WHERE status IN ('queued','running')`, (0, crypto_1.nowIso)(), "Scan interrupted by a server restart. No results from this attempt are trusted. Please rerun the scan.", "Server restarted before the scan completed.");
    return result.changes;
}
async function createAndRunScan(input) {
    const brand = await (0, db_1.get)("SELECT id, brand_name, tenant_id, website FROM brands WHERE id = ? AND tenant_id = ?", input.brandId, input.tenantId);
    if (!brand)
        throw (0, errors_1.notFound)("Brand not found.");
    let assets = await assetsForScan(input.tenantId, input.brandId);
    if (input.assetIds && input.assetIds.length > 0) {
        const allowed = new Set(input.assetIds);
        assets = assets.filter((asset) => allowed.has(asset.id));
    }
    if (assets.length === 0) {
        throw (0, errors_1.badRequest)("Add at least one ready protected asset before running a scan.");
    }
    if (input.provider === "manual") {
        if (!input.manualPageUrl || !input.manualImageUrl) {
            throw (0, errors_1.badRequest)("Manual inspection requires both the page URL and the image URL.");
        }
    }
    if (input.provider === "mock") {
        if (!config_1.config.mockDiscovery) {
            throw (0, errors_1.badRequest)("The mock discovery provider is disabled on this deployment.");
        }
        const mockFlag = await (0, db_1.get)("SELECT enabled FROM feature_flags WHERE key = 'mock_discovery'");
        if (!mockFlag || mockFlag.enabled === 0) {
            throw (0, errors_1.badRequest)("The mock discovery provider is disabled on this deployment.");
        }
    }
    if (input.provider === "crawl") {
        const status = (0, webDiscovery_1.liveDiscoveryStatus)();
        if (!status.crawlAvailable) {
            throw (0, errors_1.badRequest)(status.outboundFetchEnabled
                ? "Live web discovery is disabled on this deployment."
                : "Outbound fetching is disabled on this deployment.");
        }
        if (!input.seedUrls || input.seedUrls.length === 0) {
            throw (0, errors_1.badRequest)("Live crawl scans require at least one public seed URL.");
        }
    }
    if (input.provider === "search") {
        const resolved = await (0, searchConfig_1.resolveSearchConfig)(input.tenantId);
        if (!resolved.runtime) {
            throw (0, errors_1.badRequest)(resolved.message ||
                "Internet-wide search discovery is not configured. Connect a provider in Settings → Integrations.");
        }
    }
    const webProvider = input.provider === "crawl" || input.provider === "search";
    const maxPages = webProvider
        ? Math.min(config_1.config.crawlMaxPages, Math.max(1, input.maxPages ?? config_1.config.crawlDefaultPages))
        : 0;
    const searchConfig = input.provider === "search" ? (await (0, searchConfig_1.resolveSearchConfig)(input.tenantId)).runtime : null;
    // Google Lens image-search scans (Serper.dev, SearchAPI.io, SerpAPI) are image-only: no product-name text queries.
    const imageOnly = input.provider === "search" && (0, webDiscovery_1.isLensProvider)(searchConfig?.provider);
    const generatedQueries = imageOnly
        ? []
        : input.provider === "search" && (!input.searchQueries || input.searchQueries.length === 0)
            ? (0, webDiscovery_1.generateSearchQueries)(brand.brand_name, assets)
            : input.searchQueries ?? [];
    const cost = (0, usage_1.scanCostForAssetCount)(assets.length) + (webProvider ? Math.ceil(maxPages / 3) : 0);
    await (0, usage_1.assertScanCredits)(input.tenantId, cost);
    const scanId = input.scanId ?? (0, crypto_1.newId)("scn");
    const startedAt = (0, crypto_1.nowIso)();
    const query = {
        assetCount: assets.length,
        assetIds: assets.map((asset) => asset.id),
        ...(input.provider === "manual"
            ? { pageUrl: input.manualPageUrl, imageUrl: input.manualImageUrl }
            : {}),
        ...(input.provider === "crawl"
            ? { seedUrls: (input.seedUrls ?? []).slice(0, 5), maxPages }
            : {}),
        ...(input.provider === "search" ? { queries: generatedQueries.slice(0, 5), maxPages, method: imageOnly ? "lens" : "search" } : {}),
    };
    const initialCoverage = input.provider === "mock"
        ? "SIMULATED — generated locally. No internet search was performed."
        : input.provider === "manual"
            ? "One user-supplied public page and image inspected. No crawling or search-index coverage."
            : input.provider === "crawl"
                ? "LIVE — crawling public pages from the supplied seed URLs. robots.txt is respected. This is not internet-wide coverage."
                : imageOnly
                    ? "LIVE — sending protected asset images to Google Lens (Serper.dev, then SearchAPI.io, then SerpAPI when one is exhausted) and comparing the returned visual matches. Provider ranking and coverage apply."
                    : `LIVE — querying the configured search provider (${searchConfig ? (0, webDiscovery_1.labelForSearchProvider)(searchConfig.provider) : "not configured"}) and inspecting result pages. Provider ranking and coverage apply.`;
    const initialCoverageJson = JSON.stringify({
        provider: input.provider,
        isMock: input.provider === "mock",
        note: initialCoverage,
        ...(input.provider === "search" ? { method: imageOnly ? "lens" : "search" } : {}),
        ...(webProvider ? { pagesRequested: maxPages } : {}),
        ...(input.provider === "crawl" ? { seedUrls: (input.seedUrls ?? []).slice(0, 5) } : {}),
        ...(input.provider === "search" ? { queries: generatedQueries.slice(0, 5) } : {}),
        ...(input.provider === "manual" ? { pageUrl: input.manualPageUrl, imageUrl: input.manualImageUrl } : {}),
    });
    await (0, db_1.run)(`INSERT INTO scans (id, tenant_id, brand_id, mode, provider, provider_is_mock, status, query_json,
       scheduled_at, started_at, coverage_note, coverage_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'running', ?, NULL, ?, ?, ?, ?, ?)`, scanId, input.tenantId, input.brandId, input.mode, input.provider, input.provider === "mock" ? 1 : 0, JSON.stringify(query), startedAt, initialCoverage, initialCoverageJson, input.actor.id, startedAt);
    try {
        let items = [];
        let coverageNote = initialCoverage;
        let webCoverage = null;
        if (input.provider === "mock") {
            items = await mockDiscovery(input.tenantId, scanId, assets);
        }
        else if (input.provider === "manual") {
            items = await manualDiscovery(input.tenantId, scanId, input.manualPageUrl, input.manualImageUrl);
        }
        else {
            await (0, usage_1.assertStorage)(input.tenantId, Math.min(24_000_000, maxPages * 2_000_000));
            const scannableAssets = assets.map((asset) => ({
                ...asset,
                features: {
                    dhash: asset.dhash,
                    ahash: asset.ahash,
                    avgColor: (0, perceptual_1.parseColour)(asset.avg_color),
                    width: asset.width,
                    height: asset.height,
                },
            }));
            const outcome = await (0, webDiscovery_1.discoverPublicWeb)({
                tenantId: input.tenantId,
                scanId,
                provider: input.provider,
                assets: scannableAssets,
                brandName: brand.brand_name,
                ownDomains: (0, ownDomains_1.ownedDomains)(brand.website),
                seedUrls: input.seedUrls,
                queries: generatedQueries,
                maxPages,
                searchConfig,
            });
            items = outcome.items;
            coverageNote = outcome.coverage.note;
            webCoverage = outcome.coverage;
        }
        const thresholds = await tenantThresholds(input.tenantId);
        // Live crawl/search scans keep only results that are at least MATCH_MIN_SCORE
        // (default 70) similar to a protected asset, and never repeat a URL: not within
        // this scan and not one that an earlier scan already recorded.
        let skippedLowSimilarity = 0;
        let skippedDifferentPicture = 0;
        const nearMisses = [];
        let skippedDuplicateUrls = 0;
        let skippedOwnDomain = 0;
        if (webProvider) {
            const owned = (0, ownDomains_1.ownedDomains)(brand.website);
            const known = new Set((await (0, db_1.all)("SELECT found_url FROM scan_results WHERE tenant_id = ?", input.tenantId)).map((row) => (0, webDiscovery_1.normalizeUrlKey)(row.found_url)));
            const kept = [];
            for (const item of items) {
                // The brand's own pages are never infringement. Skipped before any scoring or storage.
                if ((0, ownDomains_1.isOwnedUrl)(item.foundUrl, owned)) {
                    skippedOwnDomain += 1;
                    continue;
                }
                const urlKey = (0, webDiscovery_1.normalizeUrlKey)(item.foundUrl);
                if (known.has(urlKey)) {
                    skippedDuplicateUrls += 1;
                    continue;
                }
                let best = 0;
                let bestAsset = null;
                for (const asset of assets) {
                    const score = (0, perceptual_1.comparePerceptual)({
                        dhash: asset.dhash,
                        ahash: asset.ahash,
                        avgColor: (0, perceptual_1.parseColour)(asset.avg_color),
                        width: asset.width,
                        height: asset.height,
                    }, item.features, thresholds).score;
                    if (score > best) {
                        best = score;
                        bestAsset = asset;
                    }
                }
                if (best < config_1.config.matchMinScore) {
                    skippedLowSimilarity += 1;
                    nearMisses.push({ score: Math.round(best), domain: item.domain, url: item.foundUrl });
                    continue;
                }
                // The fingerprints only see a coarse pattern, so look at the two pictures themselves before keeping it.
                if (config_1.config.verifyStructure && bestAsset && item.imageObjectKey) {
                    try {
                        const [assetImage, foundImage] = [await (0, storage_1.readFile)(bestAsset.thumb_key), await (0, storage_1.readFile)(item.imageObjectKey)];
                        const structure = await (0, structural_1.compareStructure)(assetImage, foundImage);
                        if (!structure.ok) {
                            skippedDifferentPicture += 1;
                            continue;
                        }
                    }
                    catch {
                        // A picture that cannot be read is not a reason to drop the result; keep it for a person to review.
                    }
                }
                known.add(urlKey);
                kept.push(item);
            }
            items = kept;
            coverageNote = `${coverageNote ? coverageNote + " " : ""}Kept ${items.length} result${items.length === 1 ? "" : "s"} at ${config_1.config.matchMinScore}% similarity or higher; skipped ${skippedLowSimilarity} below the threshold and ${skippedDuplicateUrls} duplicate URL${skippedDuplicateUrls === 1 ? "" : "s"}.${skippedOwnDomain ? ` Skipped ${skippedOwnDomain} result${skippedOwnDomain === 1 ? "" : "s"} on your own domain${owned.length === 1 ? "" : "s"} (${owned.join(", ")}).` : ""}`;
            if (skippedDifferentPicture > 0) {
                coverageNote += ` Skipped ${skippedDifferentPicture} result${skippedDifferentPicture === 1 ? "" : "s"} whose fingerprint matched but whose picture was clearly a different product.`;
            }
            nearMisses.sort((x, y) => y.score - x.score);
            if (nearMisses.length > 0) {
                coverageNote += ` Closest results below the threshold: ${nearMisses.slice(0, 5).map((miss) => `${miss.score}% ${miss.domain}`).join(", ")}.`;
            }
        }
        let matchCount = 0;
        let highPriorityNotified = 0;
        await (0, db_1.tx)(async () => {
            for (const item of items) {
                const resultId = (0, crypto_1.newId)("res");
                await (0, db_1.run)(`INSERT INTO scan_results (id, tenant_id, scan_id, found_url, domain, page_title, image_url,
             image_object_key, discovered_at, provider_ref, is_mock, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, resultId, input.tenantId, scanId, item.foundUrl, item.domain, item.pageTitle, item.imageUrl, item.imageObjectKey, (0, crypto_1.nowIso)(), item.providerRef, item.isMock ? 1 : 0, JSON.stringify(item.raw));
                const scored = assets
                    .map((asset) => {
                    const comparison = (0, perceptual_1.comparePerceptual)({
                        dhash: asset.dhash,
                        ahash: asset.ahash,
                        avgColor: (0, perceptual_1.parseColour)(asset.avg_color),
                        width: asset.width,
                        height: asset.height,
                    }, item.features, thresholds);
                    return { asset, comparison };
                })
                    .sort((a, b) => b.comparison.score - a.comparison.score)
                    .slice(0, 2)
                    .filter((entry, index) => webProvider ? entry.comparison.score >= takedown_1.REVIEW_MIN_SCORE : index === 0 || entry.comparison.score >= 45);
                for (const { asset, comparison } of scored) {
                    const matchId = (0, crypto_1.newId)("mat");
                    await (0, db_1.run)(`INSERT INTO matches (id, tenant_id, scan_result_id, asset_id, score, priority, signals_json,
               model_version, review_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`, matchId, input.tenantId, resultId, asset.id, comparison.score, comparison.priority, JSON.stringify(comparison.signals), perceptual_1.MODEL_VERSION, (0, crypto_1.nowIso)());
                    matchCount += 1;
                    // Detections are leads. Only results at the match threshold are stored; those become
                    // takedown requests after the scan completes (see autoTakedownForScan below).
                    if (comparison.priority === "high" && highPriorityNotified < 3) {
                        await (0, notifications_1.notifyHighPriorityDetection)(input.tenantId, brand.brand_name, matchId, comparison.score);
                        highPriorityNotified += 1;
                    }
                }
            }
            await (0, db_1.run)("UPDATE scans SET status = 'completed', finished_at = ?, result_count = ?, usage_credits = ?, coverage_note = ?, coverage_json = ? WHERE id = ?", (0, crypto_1.nowIso)(), items.length, cost, coverageNote, JSON.stringify(webCoverage
                ? {
                    ...webCoverage,
                    note: coverageNote,
                    matchMinScore: config_1.config.matchMinScore,
                    skippedLowSimilarity,
                    skippedDuplicateUrls,
                    skippedDifferentPicture,
                    nearMisses: nearMisses.slice(0, 10),
                }
                : {
                    provider: input.provider,
                    isMock: input.provider === "mock",
                    note: coverageNote,
                }), scanId);
            await (0, usage_1.recordUsage)(input.tenantId, "scan_credit", cost, scanId, `${input.provider} scan`);
        });
        await (0, audit_1.recordAudit)({
            tenantId: input.tenantId,
            actor: input.actor,
            action: `scan.run.${input.provider}`,
            entityType: "scan",
            entityId: scanId,
            metadata: {
                provider: input.provider,
                resultCount: items.length,
                matchCount,
                credits: cost,
                ...(webCoverage
                    ? {
                        coverage: {
                            method: webCoverage.method,
                            pagesAttempted: webCoverage.pagesAttempted,
                            pagesFetched: webCoverage.pagesFetched,
                            pagesSkippedRobots: webCoverage.pagesSkippedRobots,
                            pagesFailed: webCoverage.pagesFailed,
                            imagesInspected: webCoverage.imagesInspected,
                            imagesUsable: webCoverage.imagesUsable,
                            truncated: webCoverage.truncated,
                            queries: webCoverage.queries,
                            seedUrls: webCoverage.seedUrls,
                        },
                    }
                    : {}),
            },
        });
        // Routing: a threshold match (any platform) -> takedown request, emailed to your private mailbox straight away.
        // Demo (mock) detections are never emailed.
        // A failure here must not fail the completed scan.
        let takedown = null;
        if (input.provider !== "mock") {
            try {
                const auto = await (0, takedown_1.autoTakedownForScan)({ tenantId: input.tenantId, scanId, actor: input.actor });
                takedown = { created: auto.created };
            }
            catch (takedownError) {
                console.error("Automatic takedown failed", takedownError);
            }
        }
        return { scanId, matchCount, takedown };
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "Unknown scan failure";
        await (0, db_1.run)("UPDATE scans SET status = 'failed', finished_at = ?, error = ? WHERE id = ?", (0, crypto_1.nowIso)(), message.slice(0, 500), scanId);
        await (0, audit_1.recordAudit)({
            tenantId: input.tenantId,
            actor: input.actor,
            action: "scan.failed",
            entityType: "scan",
            entityId: scanId,
            metadata: { provider: input.provider, error: message },
        });
        throw error;
    }
}
function scheduleNext(cadence, from = new Date()) {
    const next = new Date(from);
    next.setUTCDate(next.getUTCDate() + (cadence === "daily" ? 1 : 7));
    return next.toISOString();
}
//# sourceMappingURL=discovery.js.map