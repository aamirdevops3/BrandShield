import fs from "node:fs";
import { config } from "../config";
import { all, get, run, tx } from "../db";
import { newId, nowIso, slugify } from "../lib/crypto";
import { AppError, badRequest, notFound } from "../lib/errors";
import { isOwnedUrl, ownedDomains } from "../lib/ownDomains";
import { compareStructure } from "../lib/structural";
import {
  comparePerceptual,
  DEFAULT_THRESHOLDS,
  MODEL_VERSION,
  parseColour,
  type ImageFeatures,
} from "../lib/perceptual";
import type { TenantSettings } from "../types";
import { inspectImage, extractFeatures, makeVariant, generateAbstractImage } from "./images";
import { readFile, saveBuffer } from "./storage";
import { assertScanCredits, assertStorage, recordUsage, scanCostForAssetCount } from "./usage";
import { notifyHighPriorityDetection } from "./notifications";
import { recordAudit } from "./audit";
import { autoTakedownForScan, REVIEW_MIN_SCORE } from "./takedown";
import { fetchPublic } from "./safeFetch";
import {
  discoverPublicWeb,
  generateSearchQueries,
  isLensProvider,
  labelForSearchProvider,
  liveDiscoveryStatus,
  normalizeUrlKey,
  type ScannableAsset,
  type WebCoverage,
} from "./webDiscovery";
import { resolveSearchConfig } from "./searchConfig";

export interface AssetForScan {
  id: string;
  brand_id: string;
  title: string;
  asset_type: string;
  sku: string | null;
  collection: string | null;
  dhash: string;
  ahash: string;
  avg_color: string;
  width: number;
  height: number;
  object_key: string;
  thumb_key: string;
  original_name: string | null;
}

export interface ScanActor {
  id: string;
  email: string;
}

interface DiscoveredItem {
  foundUrl: string;
  domain: string;
  pageTitle: string;
  imageUrl: string;
  imageObjectKey: string | null;
  isMock: boolean;
  providerRef: string;
  raw: Record<string, unknown>;
  features: ImageFeatures;
}

export type { DiscoveredItem };

const MOCK_DOMAINS = [
  "mock-market.example",
  "repost-hub.example",
  "outlet-clone.example",
  "social-pin.example",
  "print-on-demand.example",
];

export async function assetsForScan(tenantId: string, brandId: string): Promise<AssetForScan[]> {
  return await all<AssetForScan>(
    `SELECT a.id, a.brand_id, a.title, a.asset_type, a.sku, a.collection, a.dhash, a.ahash, a.avg_color,
            a.width, a.height, v.object_key, v.thumb_key, v.original_name
     FROM assets a
     JOIN asset_versions v ON v.asset_id = a.id AND v.version = a.current_version
     WHERE a.tenant_id = ? AND a.brand_id = ? AND a.status = 'ready'
     ORDER BY a.created_at ASC`,
    tenantId,
    brandId,
  );
}

async function tenantThresholds(tenantId: string): Promise<{ high: number; medium: number }> {
  const row = await get<{ settings_json: string }>("SELECT settings_json FROM tenants WHERE id = ?", tenantId);
  let settings: TenantSettings = {};
  try {
    settings = JSON.parse(row?.settings_json ?? "{}") as TenantSettings;
  } catch {
    settings = {};
  }
  return {
    high: settings.matchThresholdHigh ?? DEFAULT_THRESHOLDS.high,
    medium: settings.matchThresholdMedium ?? DEFAULT_THRESHOLDS.medium,
  };
}

function titleCaseDomain(domain: string): string {
  return domain
    .replace(".example", "")
    .split(/[.-]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

async function mockDiscovery(
  tenantId: string,
  scanId: string,
  assets: AssetForScan[],
): Promise<DiscoveredItem[]> {
  const items: DiscoveredItem[] = [];
  const suffixes = ["sale", "new-drop", "bestseller", "limited", "restock"];
  for (const [assetIndex, asset] of assets.slice(0, 4).entries()) {
    const variants = assetIndex === 0 ? 2 : 1;
    for (let v = 0; v < variants; v += 1) {
      const seed = assetIndex * 3 + v;
      const domain = MOCK_DOMAINS[(assetIndex + v) % MOCK_DOMAINS.length];
      const slug = `${slugify(asset.title)}-${suffixes[seed % suffixes.length]}`;
      const buffer = await makeVariant(await readFile(asset.object_key), seed);
      const key = `tenants/${tenantId}/scans/${scanId}/mock-${asset.id}-${v}.jpg`;
      await saveBuffer(key, buffer);
      const features = await extractFeatures(buffer);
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
    const buffer = await generateAbstractImage(scanId.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0));
    const key = `tenants/${tenantId}/scans/${scanId}/mock-unrelated.jpg`;
    await saveBuffer(key, buffer);
    const features = await extractFeatures(buffer);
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

function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return null;
  return match[1].replace(/\s+/g, " ").trim().slice(0, 240);
}

async function manualDiscovery(
  tenantId: string,
  scanId: string,
  pageUrl: string,
  imageUrl: string,
): Promise<DiscoveredItem[]> {
  const page = await fetchPublic(pageUrl, { maxBytes: 2 * 1024 * 1024, accept: "text/html,application/xhtml+xml" });
  if (page.status >= 400) {
    throw new AppError(502, "provider_unavailable", `The page returned HTTP ${page.status}.`);
  }
  const image = await fetchPublic(imageUrl, {
    maxBytes: 10 * 1024 * 1024,
    accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
  });
  if (image.status >= 400) {
    throw new AppError(502, "provider_unavailable", `The image returned HTTP ${image.status}.`);
  }
  const inspected = await inspectImage(image.buffer);
  const features = await extractFeatures(image.buffer);
  await assertStorage(tenantId, image.buffer.length);
  const extension = inspected.format === "jpeg" ? "jpg" : inspected.format;
  const key = `tenants/${tenantId}/scans/${scanId}/manual-source.${extension}`;
  await saveBuffer(key, image.buffer);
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

export async function recoverInterruptedScans(): Promise<number> {
  const result = await run(
    `UPDATE scans SET status = 'failed', finished_at = ?, coverage_note = ?, error = ?
     WHERE status IN ('queued','running')`,
    nowIso(),
    "Scan interrupted by a server restart. No results from this attempt are trusted. Please rerun the scan.",
    "Server restarted before the scan completed.",
  );
  return result.changes;
}

export type DiscoveryProvider = "mock" | "manual" | "crawl" | "search";

export interface RunScanInput {
  tenantId: string;
  brandId: string;
  mode: "manual" | "scheduled";
  provider: DiscoveryProvider;
  actor: ScanActor;
  assetIds?: string[];
  manualPageUrl?: string;
  manualImageUrl?: string;
  seedUrls?: string[];
  searchQueries?: string[];
  maxPages?: number;
  scanId?: string;
}

export async function createAndRunScan(input: RunScanInput): Promise<{
  scanId: string;
  matchCount: number;
  takedown: { created: number } | null;
}> {
  const brand = await get<{ id: string; brand_name: string; tenant_id: string; website: string | null }>(
    "SELECT id, brand_name, tenant_id, website FROM brands WHERE id = ? AND tenant_id = ?",
    input.brandId,
    input.tenantId,
  );
  if (!brand) throw notFound("Brand not found.");

  let assets = await assetsForScan(input.tenantId, input.brandId);
  if (input.assetIds && input.assetIds.length > 0) {
    const allowed = new Set(input.assetIds);
    assets = assets.filter((asset) => allowed.has(asset.id));
  }
  if (assets.length === 0) {
    throw badRequest("Add at least one ready protected asset before running a scan.");
  }
  if (input.provider === "manual") {
    if (!input.manualPageUrl || !input.manualImageUrl) {
      throw badRequest("Manual inspection requires both the page URL and the image URL.");
    }
  }
  if (input.provider === "mock") {
    if (!config.mockDiscovery) {
      throw badRequest("The mock discovery provider is disabled on this deployment.");
    }
    const mockFlag = await get<{ enabled: number }>("SELECT enabled FROM feature_flags WHERE key = 'mock_discovery'");
    if (!mockFlag || mockFlag.enabled === 0) {
      throw badRequest("The mock discovery provider is disabled on this deployment.");
    }
  }
  if (input.provider === "crawl") {
    const status = liveDiscoveryStatus();
    if (!status.crawlAvailable) {
      throw badRequest(
        status.outboundFetchEnabled
          ? "Live web discovery is disabled on this deployment."
          : "Outbound fetching is disabled on this deployment.",
      );
    }
    if (!input.seedUrls || input.seedUrls.length === 0) {
      throw badRequest("Live crawl scans require at least one public seed URL.");
    }
  }
  if (input.provider === "search") {
    const resolved = await resolveSearchConfig(input.tenantId);
    if (!resolved.runtime) {
      throw badRequest(
        resolved.message ||
          "Internet-wide search discovery is not configured. Connect a provider in Settings → Integrations.",
      );
    }
  }

  const webProvider = input.provider === "crawl" || input.provider === "search";
  const maxPages = webProvider
    ? Math.min(config.crawlMaxPages, Math.max(1, input.maxPages ?? config.crawlDefaultPages))
    : 0;
  const searchConfig = input.provider === "search" ? (await resolveSearchConfig(input.tenantId)).runtime : null;
  // Google Lens image-search scans (Serper.dev, SearchAPI.io, SerpAPI) are image-only: no product-name text queries.
  const imageOnly = input.provider === "search" && isLensProvider(searchConfig?.provider);
  const generatedQueries = imageOnly
    ? []
    : input.provider === "search" && (!input.searchQueries || input.searchQueries.length === 0)
      ? generateSearchQueries(brand.brand_name, assets)
      : input.searchQueries ?? [];
  const cost = scanCostForAssetCount(assets.length) + (webProvider ? Math.ceil(maxPages / 3) : 0);
  await assertScanCredits(input.tenantId, cost);

  const scanId = input.scanId ?? newId("scn");
  const startedAt = nowIso();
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
  const initialCoverage =
    input.provider === "mock"
      ? "SIMULATED — generated locally. No internet search was performed."
      : input.provider === "manual"
        ? "One user-supplied public page and image inspected. No crawling or search-index coverage."
        : input.provider === "crawl"
          ? "LIVE — crawling public pages from the supplied seed URLs. robots.txt is respected. This is not internet-wide coverage."
          : imageOnly
            ? "LIVE — sending protected asset images to Google Lens (Serper.dev, then SearchAPI.io, then SerpAPI when one is exhausted) and comparing the returned visual matches. Provider ranking and coverage apply."
            : `LIVE — querying the configured search provider (${searchConfig ? labelForSearchProvider(searchConfig.provider) : "not configured"}) and inspecting result pages. Provider ranking and coverage apply.`;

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

  await run(
    `INSERT INTO scans (id, tenant_id, brand_id, mode, provider, provider_is_mock, status, query_json,
       scheduled_at, started_at, coverage_note, coverage_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'running', ?, NULL, ?, ?, ?, ?, ?)`,
    scanId,
    input.tenantId,
    input.brandId,
    input.mode,
    input.provider,
    input.provider === "mock" ? 1 : 0,
    JSON.stringify(query),
    startedAt,
    initialCoverage,
    initialCoverageJson,
    input.actor.id,
    startedAt,
  );

  try {
    let items: DiscoveredItem[] = [];
    let coverageNote = initialCoverage;
    let webCoverage: WebCoverage | null = null;
    if (input.provider === "mock") {
      items = await mockDiscovery(input.tenantId, scanId, assets);
    } else if (input.provider === "manual") {
      items = await manualDiscovery(
        input.tenantId,
        scanId,
        input.manualPageUrl as string,
        input.manualImageUrl as string,
      );
    } else {
      await assertStorage(input.tenantId, Math.min(24_000_000, maxPages * 2_000_000));
      const scannableAssets: ScannableAsset[] = assets.map((asset) => ({
        ...asset,
        features: {
          dhash: asset.dhash,
          ahash: asset.ahash,
          avgColor: parseColour(asset.avg_color),
          width: asset.width,
          height: asset.height,
        },
      }));
      const outcome = await discoverPublicWeb({
        tenantId: input.tenantId,
        scanId,
        provider: input.provider,
        assets: scannableAssets,
        brandName: brand.brand_name,
        ownDomains: ownedDomains(brand.website),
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
    const nearMisses: { score: number; domain: string; url: string }[] = [];
    let skippedDuplicateUrls = 0;
    let skippedOwnDomain = 0;
    if (webProvider) {
      const owned = ownedDomains(brand.website);
      const known = new Set(
        (await all<{ found_url: string }>("SELECT found_url FROM scan_results WHERE tenant_id = ?", input.tenantId)).map((row) =>
          normalizeUrlKey(row.found_url),
        ),
      );
      const kept: typeof items = [];
      for (const item of items) {
        // The brand's own pages are never infringement. Skipped before any scoring or storage.
        if (isOwnedUrl(item.foundUrl, owned)) {
          skippedOwnDomain += 1;
          continue;
        }
        const urlKey = normalizeUrlKey(item.foundUrl);
        if (known.has(urlKey)) {
          skippedDuplicateUrls += 1;
          continue;
        }
        let best = 0;
        let bestAsset: (typeof assets)[number] | null = null;
        for (const asset of assets) {
          const score = comparePerceptual(
            {
              dhash: asset.dhash,
              ahash: asset.ahash,
              avgColor: parseColour(asset.avg_color),
              width: asset.width,
              height: asset.height,
            },
            item.features,
            thresholds,
          ).score;
          if (score > best) {
            best = score;
            bestAsset = asset;
          }
        }
        if (best < config.matchMinScore) {
          skippedLowSimilarity += 1;
          nearMisses.push({ score: Math.round(best), domain: item.domain, url: item.foundUrl });
          continue;
        }
        // The fingerprints only see a coarse pattern, so look at the two pictures themselves before keeping it.
        if (config.verifyStructure && bestAsset && item.imageObjectKey) {
          try {
            const [assetImage, foundImage] = [await readFile(bestAsset.thumb_key), await readFile(item.imageObjectKey)];
            const structure = await compareStructure(assetImage, foundImage);
            if (!structure.ok) {
              skippedDifferentPicture += 1;
              continue;
            }
          } catch {
            // A picture that cannot be read is not a reason to drop the result; keep it for a person to review.
          }
        }
        known.add(urlKey);
        kept.push(item);
      }
      items = kept;
      coverageNote = `${coverageNote ? coverageNote + " " : ""}Kept ${items.length} result${items.length === 1 ? "" : "s"} at ${config.matchMinScore}% similarity or higher; skipped ${skippedLowSimilarity} below the threshold and ${skippedDuplicateUrls} duplicate URL${skippedDuplicateUrls === 1 ? "" : "s"}.${skippedOwnDomain ? ` Skipped ${skippedOwnDomain} result${skippedOwnDomain === 1 ? "" : "s"} on your own domain${owned.length === 1 ? "" : "s"} (${owned.join(", ")}).` : ""}`;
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

    await tx(async () => {
      for (const item of items) {
        const resultId = newId("res");
        await run(
          `INSERT INTO scan_results (id, tenant_id, scan_id, found_url, domain, page_title, image_url,
             image_object_key, discovered_at, provider_ref, is_mock, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          resultId,
          input.tenantId,
          scanId,
          item.foundUrl,
          item.domain,
          item.pageTitle,
          item.imageUrl,
          item.imageObjectKey,
          nowIso(),
          item.providerRef,
          item.isMock ? 1 : 0,
          JSON.stringify(item.raw),
        );

        const scored = assets
          .map((asset) => {
            const comparison = comparePerceptual(
              {
                dhash: asset.dhash,
                ahash: asset.ahash,
                avgColor: parseColour(asset.avg_color),
                width: asset.width,
                height: asset.height,
              },
              item.features,
              thresholds,
            );
            return { asset, comparison };
          })
          .sort((a, b) => b.comparison.score - a.comparison.score)
          .slice(0, 2)
          .filter((entry, index) =>
            webProvider ? entry.comparison.score >= REVIEW_MIN_SCORE : index === 0 || entry.comparison.score >= 45,
          );

        for (const { asset, comparison } of scored) {
          const matchId = newId("mat");
          await run(
            `INSERT INTO matches (id, tenant_id, scan_result_id, asset_id, score, priority, signals_json,
               model_version, review_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
            matchId,
            input.tenantId,
            resultId,
            asset.id,
            comparison.score,
            comparison.priority,
            JSON.stringify(comparison.signals),
            MODEL_VERSION,
            nowIso(),
          );
          matchCount += 1;
          // Detections are leads. Only results at the match threshold are stored; those become
          // takedown requests after the scan completes (see autoTakedownForScan below).
          if (comparison.priority === "high" && highPriorityNotified < 3) {
            await notifyHighPriorityDetection(input.tenantId, brand.brand_name, matchId, comparison.score);
            highPriorityNotified += 1;
          }
        }
      }

      await run(
        "UPDATE scans SET status = 'completed', finished_at = ?, result_count = ?, usage_credits = ?, coverage_note = ?, coverage_json = ? WHERE id = ?",
        nowIso(),
        items.length,
        cost,
        coverageNote,
        JSON.stringify(
          webCoverage
            ? {
                ...webCoverage,
                note: coverageNote,
                matchMinScore: config.matchMinScore,
                skippedLowSimilarity,
                skippedDuplicateUrls,
                skippedDifferentPicture,
                nearMisses: nearMisses.slice(0, 10),
              }
            : {
                provider: input.provider,
                isMock: input.provider === "mock",
                note: coverageNote,
              },
        ),
        scanId,
      );
      await recordUsage(input.tenantId, "scan_credit", cost, scanId, `${input.provider} scan`);
    });

    await recordAudit({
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
    let takedown: { created: number } | null = null;
    if (input.provider !== "mock") {
      try {
        const auto = await autoTakedownForScan({ tenantId: input.tenantId, scanId, actor: input.actor });
        takedown = { created: auto.created };
      } catch (takedownError) {
        console.error("Automatic takedown failed", takedownError);
      }
    }

    return { scanId, matchCount, takedown };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown scan failure";
    await run(
      "UPDATE scans SET status = 'failed', finished_at = ?, error = ? WHERE id = ?",
      nowIso(),
      message.slice(0, 500),
      scanId,
    );
    await recordAudit({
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

export function scheduleNext(cadence: "daily" | "weekly", from = new Date()): string {
  const next = new Date(from);
  next.setUTCDate(next.getUTCDate() + (cadence === "daily" ? 1 : 7));
  return next.toISOString();
}
