import { load } from "cheerio";
import { config } from "../config";
import { AppError } from "../lib/errors";
import { isOwnedUrl } from "../lib/ownDomains";
import { comparePerceptual, parseColour, type ImageFeatures } from "../lib/perceptual";
import { sha256 } from "../lib/crypto";
import { isGoogleRedirect, isSearchEngine, plainRedirectTarget } from "../lib/searchEngines";
import { assertPublicUrl, fetchPublic } from "./safeFetch";
import { extractFeatures, inspectImage, makeWebCopy } from "./images";
import { saveBuffer, signDownload } from "./storage";
import type { AssetForScan, DiscoveredItem } from "./discovery";

export const BOT_USER_AGENT =
  "BrandShieldBot/0.2 (brand-protection monitoring; respects robots.txt; contact the workspace operator)";

const DEFAULT_CRAWL_DELAY_MS = 900;
const MAX_CRAWL_DELAY_MS = 5000;
const PAGE_MAX_BYTES = 2_500_000;
const IMAGE_MAX_BYTES = 10_000_000;
const MIN_IMAGE_SIDE = 180;
const MIN_IMAGE_AREA = 60_000;
const MIN_DISCOVERY_SCORE = 45;

/** Assets imported from a web address keep that address as original_name ("csvurl:<url>"). */
export function sourceImageUrl(originalName: string | null | undefined): string | null {
  const match = /^csvurl:(https?:\/\/\S+)$/i.exec(originalName ?? "");
  return match ? match[1] : null;
}

export interface ScannableAsset extends AssetForScan {
  features: ImageFeatures;
}

export interface PageStats {
  url: string;
  status: "fetched" | "skipped_robots" | "failed" | "no_image";
  httpStatus?: number;
  title?: string;
  imagesInspected: number;
  imagesUsable: number;
  bestScore: number | null;
  error?: string;
}

export interface WebCoverage {
  provider: "crawl" | "search";
  queries: string[];
  seedUrls: string[];
  pagesRequested: number;
  pagesAttempted: number;
  pagesFetched: number;
  pagesSkippedRobots: number;
  pagesFailed: number;
  imagesInspected: number;
  imagesUsable: number;
  matchesFound: number;
  method?: "lens" | "search";
  durationMs: number;
  truncated: boolean;
  errors: string[];
  note: string;
}

export interface WebDiscoveryOutcome {
  items: DiscoveredItem[];
  coverage: WebCoverage;
  pageStats: PageStats[];
}

/* ------------------------------- availability ------------------------------ */

export type SearchProviderKey = "serper" | "searchapi" | "serpapi" | "bing" | "google_cse";
export type LensProviderKey = "serper" | "searchapi" | "serpapi";

/** Providers that search by image (Google Lens) instead of by text query. */
export function isLensProvider(provider: string | undefined | null): provider is LensProviderKey {
  return provider === "serper" || provider === "searchapi" || provider === "serpapi";
}

export interface SearchRuntimeConfig {
  provider: SearchProviderKey;
  apiKey: string;
  engineId: string;
  market: string;
  resultLimit: number;
  source: "platform" | "tenant";
  /** Image-search providers tried, in order, when this (primary) one is exhausted or failing. */
  fallbacks?: SearchRuntimeConfig[];
}

export function labelForSearchProvider(provider: string): string {
  switch (provider) {
    case "bing":
      return "Bing Web Search API";
    case "serpapi":
      return "SerpAPI (Google Lens)";
    case "serper":
      return "Serper.dev (Google Lens)";
    case "searchapi":
      return "SearchAPI.io (Google Lens)";
    case "google_cse":
      return "Google Programmable Search";
    default:
      return "not configured";
  }
}

export function searchProviderLabel(provider: string = config.searchProvider): string {
  return labelForSearchProvider(provider);
}

/** "Serper.dev → SearchAPI.io → SerpAPI" for a runtime with fallbacks. */
export function runtimeLabel(runtime: SearchRuntimeConfig): string {
  const names = [runtime, ...(runtime.fallbacks ?? [])].map((entry) => labelForSearchProvider(entry.provider).replace(/ \(Google Lens\)$/, ""));
  return names.join(" → ");
}

/* ---- Image search order: Serper.dev, then SearchAPI.io, then SerpAPI. A provider is skipped while exhausted. ---- */

const exhaustedUntil = new Map<string, number>();

export function providerIsExhausted(provider: string): boolean {
  return Date.now() < (exhaustedUntil.get(provider) ?? 0);
}

export function markProviderExhausted(provider: string): void {
  exhaustedUntil.set(provider, Date.now() + config.lensProviderCooldownMinutes * 60_000);
}

export function resetProviderExhaustion(): void {
  exhaustedUntil.clear();
}

/**
 * Builds the image-search chain: Serper.dev and SearchAPI.io (when their keys are in the environment) come first, then
 * the given SerpAPI runtime (organization or platform). With no environment keys the runtime is returned unchanged.
 */
export function withLensChain(base: SearchRuntimeConfig | null): SearchRuntimeConfig | null {
  if (base?.provider === "serper" || base?.provider === "searchapi") return base; // already built
  const make = (provider: LensProviderKey, apiKey: string): SearchRuntimeConfig => ({
    provider,
    apiKey,
    engineId: "",
    market: config.searchMarket,
    resultLimit: config.searchResultLimit,
    source: "platform",
  });
  const chain: SearchRuntimeConfig[] = [];
  if (config.serperApiKey) chain.push(make("serper", config.serperApiKey));
  if (config.searchApiIoKey) chain.push(make("searchapi", config.searchApiIoKey));
  if (chain.length === 0) return base;
  if (base?.provider === "serpapi") chain.push(base);
  const [first, ...rest] = chain;
  return { ...first, fallbacks: rest };
}

function baseEnvSearchConfig(): SearchRuntimeConfig | null {
  if (config.searchProvider === "none" || !config.searchApiKey.trim()) return null;
  if (config.searchProvider === "google_cse" && !config.searchEngineId.trim()) return null;
  return {
    provider: config.searchProvider,
    apiKey: config.searchApiKey,
    engineId: config.searchEngineId,
    market: config.searchMarket,
    resultLimit: config.searchResultLimit,
    source: "platform",
  };
}

export function envSearchConfig(): SearchRuntimeConfig | null {
  return withLensChain(baseEnvSearchConfig());
}

export function searchIsConfigured(runtime?: SearchRuntimeConfig | null): boolean {
  const effective = runtime === undefined ? envSearchConfig() : runtime;
  return Boolean(effective && effective.apiKey.trim());
}

export function liveDiscoveryStatus(runtime?: SearchRuntimeConfig | null): {
  crawlAvailable: boolean;
  crawlEnabled: boolean;
  outboundFetchEnabled: boolean;
  searchAvailable: boolean;
  searchProvider: string;
  searchProviderLabel: string;
  searchMode: "lens" | "text";
  searchSource: "platform" | "tenant" | "none";
  searchSetupHint: string;
} {
  const outbound = config.enableOutboundFetch;
  const effective = runtime === undefined ? envSearchConfig() : runtime;
  const lens = isLensProvider(effective?.provider);
  const needsPublicBaseUrl = lens && !config.publicBaseUrl;
  return {
    crawlAvailable: outbound && config.liveDiscovery,
    crawlEnabled: config.liveDiscovery,
    outboundFetchEnabled: outbound,
    searchAvailable: outbound && config.liveDiscovery && Boolean(effective) && !needsPublicBaseUrl,
    searchProvider: effective?.provider ?? "none",
    searchProviderLabel: effective ? runtimeLabel(effective) : "not configured",
    searchMode: lens ? "lens" : "text",
    searchSource: effective?.source ?? "none",
    searchSetupHint: effective
      ? needsPublicBaseUrl
        ? "Google Lens image search sends a short-lived link to the protected image, so PUBLIC_BASE_URL must be set to a public HTTPS URL that reaches this server (for example a cloudflared tunnel). Set it and restart the server."
        : lens
          ? `Google Lens image search is configured (${runtimeLabel(effective)}). Providers are tried in that order; one is skipped while its quota is exhausted.`
          : `Search API credentials are ${effective.source === "tenant" ? "configured for this organization" : "configured at the platform level"}.`
      : "Set SERPER_API_KEY and/or SEARCHAPI_API_KEY in the server environment, or connect SerpAPI in Settings → Integrations.",
  };
}

/* --------------------------------- robots --------------------------------- */

export interface RobotsPolicy {
  rules: { allow: boolean; pattern: string }[];
  crawlDelayMs: number;
  source: "fetched" | "not_found" | "unreachable" | "denied";
}

interface RobotsGroup {
  agents: string[];
  rules: { allow: boolean; pattern: string }[];
  delaySeconds?: number;
}

export function parseRobots(text: string, userAgent = "brandshieldbot"): RobotsPolicy {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup = { agents: [], rules: [] };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();

    if (field === "user-agent") {
      if (current.rules.length > 0 || current.delaySeconds !== undefined) {
        groups.push(current);
        current = { agents: [], rules: [] };
      }
      if (value) current.agents.push(value.toLowerCase());
      continue;
    }
    if (current.agents.length === 0) continue;
    if (field === "disallow" || field === "allow") {
      if (!value) continue;
      current.rules.push({ allow: field === "allow", pattern: value });
    } else if (field === "crawl-delay") {
      const seconds = Number.parseFloat(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.delaySeconds = seconds;
    }
  }
  if (current.agents.length > 0) groups.push(current);

  const specific = groups.find((group) => group.agents.includes(userAgent.toLowerCase()));
  const fallback = groups.find((group) => group.agents.includes("*"));
  const chosen = specific ?? fallback;
  if (!chosen) {
    return { rules: [], crawlDelayMs: DEFAULT_CRAWL_DELAY_MS, source: "fetched" };
  }
  const delay = chosen.delaySeconds !== undefined ? chosen.delaySeconds * 1000 : DEFAULT_CRAWL_DELAY_MS;
  return {
    rules: chosen.rules,
    crawlDelayMs: Math.min(MAX_CRAWL_DELAY_MS, Math.max(250, delay)),
    source: "fetched",
  };
}

function robotsPatternMatches(pattern: string, pathname: string): boolean {
  const anchoredEnd = pattern.endsWith("$");
  const body = anchoredEnd ? pattern.slice(0, -1) : pattern;
  const escaped = body.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  const expression = new RegExp(`^${escaped}${anchoredEnd ? "$" : ""}`);
  return expression.test(pathname);
}

export function robotsAllows(policy: RobotsPolicy, pathname: string): boolean {
  if (policy.rules.length === 0) return true;
  let bestLength = -1;
  let allowed = true;
  for (const rule of policy.rules) {
    if (!robotsPatternMatches(rule.pattern, pathname)) continue;
    const length = rule.pattern.length;
    if (length > bestLength || (length === bestLength && rule.allow)) {
      bestLength = length;
      allowed = rule.allow;
    }
  }
  return allowed;
}

const robotsCache = new Map<string, Promise<RobotsPolicy>>();

async function robotsForUrl(rawUrl: string): Promise<RobotsPolicy> {
  const origin = new URL(rawUrl).origin;
  const cached = robotsCache.get(origin);
  if (cached) return cached;
  const promise = (async (): Promise<RobotsPolicy> => {
    try {
      const response = await fetchPublic(`${origin}/robots.txt`, {
        maxBytes: 256_000,
        timeoutMs: 8_000,
        accept: "text/plain,text/*;q=0.8,*/*;q=0.1",
        userAgent: BOT_USER_AGENT,
      });
      if ([404, 410].includes(response.status)) {
        return { rules: [], crawlDelayMs: DEFAULT_CRAWL_DELAY_MS, source: "not_found" };
      }
      if ([401, 403].includes(response.status) || response.status >= 500) {
        return {
          rules: [{ allow: false, pattern: "/" }],
          crawlDelayMs: DEFAULT_CRAWL_DELAY_MS,
          source: "denied",
        };
      }
      if (response.status >= 400) {
        return {
          rules: [{ allow: false, pattern: "/" }],
          crawlDelayMs: DEFAULT_CRAWL_DELAY_MS,
          source: "denied",
        };
      }
      const policy = parseRobots(response.buffer.toString("utf8"));
      return { ...policy, source: "fetched" };
    } catch {
      // RFC 9309 treats an unreachable robots.txt as "may allow". Log it via
      // the policy source; explicit disallow rules still apply when fetched.
      return {
        rules: [],
        crawlDelayMs: DEFAULT_CRAWL_DELAY_MS,
        source: "unreachable",
      };
    }
  })();
  robotsCache.set(origin, promise);
  return promise;
}

const lastRequestByHost = new Map<string, number>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function politeWait(rawUrl: string, delayMs: number): Promise<void> {
  const host = new URL(rawUrl).host;
  const last = lastRequestByHost.get(host) ?? 0;
  const wait = Math.max(0, last + delayMs - Date.now());
  if (wait > 0) await sleep(wait);
  lastRequestByHost.set(host, Date.now());
}

/* ----------------------------- HTML extraction ---------------------------- */

export interface ImageCandidate {
  url: string;
  score: number;
}

function resolveHttpUrl(value: string, base: string): URL | null {
  try {
    const url = new URL(value.trim(), base);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    const extension = url.pathname.split(".").pop()?.toLowerCase() ?? "";
    if (["svg", "gif", "ico", "bmp", "tif", "tiff", "mp4", "webm", "pdf"].includes(extension)) return null;
    if (/(?:^|[/_.-])(favicon|sprite|spinner|loader|pixel|tracking|placeholder|blank|transparent)(?:[/_.-]|$)/i.test(url.pathname)) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function srcsetFirst(value: string | undefined): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  if (!first) return null;
  return first.split(/\s+/)[0] ?? null;
}

export function extractImageCandidates(html: string, pageUrl: string, limit = 14): ImageCandidate[] {
  const $ = load(html);
  const seen = new Set<string>();
  const candidates: ImageCandidate[] = [];

  const push = (value: string | undefined, baseScore: number) => {
    if (!value) return;
    const resolved = resolveHttpUrl(value, pageUrl);
    if (!resolved) return;
    const url = resolved.toString();
    if (seen.has(url) || url === pageUrl) return;
    seen.add(url);
    let score = baseScore;
    if (/(product|upload|media|large|original|item|listing|photo|gallery)/i.test(resolved.pathname)) score += 400;
    candidates.push({ url, score });
  };

  $('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"]').each((_, element) => {
    push($(element).attr("content"), 10_000);
  });

  $("img").each((_, element) => {
    const $image = $(element);
    const width = Number.parseInt($image.attr("width") ?? "", 10);
    const height = Number.parseInt($image.attr("height") ?? "", 10);
    const declaredArea = Number.isFinite(width) && Number.isFinite(height) ? Math.min(width * height, 2_000_000) : 0;
    const attrs = ["data-src", "data-lazy-src", "data-original", "data-url", "src"];
    let source: string | undefined;
    for (const attribute of attrs) {
      const value = $image.attr(attribute);
      if (value) {
        source = value;
        break;
      }
    }
    if (!source) {
      source = srcsetFirst($image.attr("srcset")) ?? srcsetFirst($image.attr("data-srcset")) ?? undefined;
    }
    push(source, declaredArea);
  });

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, limit);
}

export function extractSameOriginLinks(html: string, pageUrl: string, limit = 24): string[] {
  const $ = load(html);
  const base = new URL(pageUrl);
  const seen = new Set<string>();
  const links: string[] = [];
  $("a[href]").each((_, element) => {
    const raw = $(element).attr("href");
    if (!raw) return;
    let url: URL;
    try {
      url = new URL(raw, base);
    } catch {
      return;
    }
    if (!["http:", "https:"].includes(url.protocol)) return;
    if (url.origin !== base.origin) return;
    url.hash = "";
    const path = url.pathname.toLowerCase();
    if (/(logout|signout|sign-in|login|cart|checkout|account|wp-admin|feed|rss)(\/|$|\.)/.test(path)) return;
    const extension = path.split(".").pop() ?? "";
    if (["pdf", "zip", "png", "jpg", "jpeg", "webp", "gif", "svg", "mp4", "mp3", "css", "js"].includes(extension)) return;
    const normalized = url.toString();
    if (seen.has(normalized) || normalized === pageUrl) return;
    seen.add(normalized);
    links.push(normalized);
  });
  return links.slice(0, limit);
}

/* ------------------------------- search API ------------------------------- */

interface SearchResult {
  url: string;
  title: string;
}

async function fetchJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError(502, "provider_unavailable", "The search provider could not be reached.");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new AppError(
      502,
      "provider_unavailable",
      `The search provider returned HTTP ${response.status}. Check credentials, quota and provider status.`,
      { status: response.status, detail: detail.slice(0, 300) },
    );
  }
  try {
    return await response.json();
  } catch {
    throw new AppError(502, "provider_unavailable", "The search provider returned an unreadable response.");
  }
}

async function runSearchQuery(query: string, runtime: SearchRuntimeConfig): Promise<SearchResult[]> {
  if (!runtime || !runtime.apiKey.trim()) {
    throw new AppError(503, "provider_unavailable", "Internet-wide search discovery is not configured on this deployment.");
  }
  if (runtime.provider === "bing") {
    const url = `https://api.bing.microsoft.com/v7.0/search?q=${encodeURIComponent(query)}&count=${runtime.resultLimit}&mkt=${encodeURIComponent(runtime.market)}&responseFilter=Webpages&textDecorations=false`;
    const data = await fetchJson(url, { "Ocp-Apim-Subscription-Key": runtime.apiKey });
    const values = Array.isArray(data?.webPages?.value) ? data.webPages.value : [];
    return values
      .map((entry: any) => ({ url: String(entry?.url ?? entry?.link ?? ""), title: String(entry?.name ?? "") }))
      .filter((entry: SearchResult) => entry.url);
  }
  if (runtime.provider === "serpapi") {
    const url = `https://serpapi.com/search.json?engine=google&q=${encodeURIComponent(query)}&num=${runtime.resultLimit}&hl=en&gl=uk&api_key=${encodeURIComponent(runtime.apiKey)}`;
    const data = await fetchJson(url);
    const values = Array.isArray(data?.organic_results) ? data.organic_results : [];
    return values
      .map((entry: any) => ({ url: String(entry?.link ?? ""), title: String(entry?.title ?? "") }))
      .filter((entry: SearchResult) => entry.url);
  }
  if (runtime.provider === "google_cse") {
    if (!runtime.engineId.trim()) {
      throw new AppError(400, "bad_request", "Google Programmable Search requires a Search Engine ID (cx).");
    }
    const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(runtime.apiKey)}&cx=${encodeURIComponent(runtime.engineId)}&num=${Math.min(10, runtime.resultLimit)}&q=${encodeURIComponent(query)}`;
    const data = await fetchJson(url);
    const values = Array.isArray(data?.items) ? data.items : [];
    return values
      .map((entry: any) => ({ url: String(entry?.link ?? ""), title: String(entry?.title ?? "") }))
      .filter((entry: SearchResult) => entry.url);
  }
  throw new AppError(503, "provider_unavailable", "Unknown search provider configuration.");
}

export async function testSearchProvider(
  runtime: SearchRuntimeConfig,
  query: string,
): Promise<{ provider: string; query: string; resultCount: number; sample: { host: string; title: string }[] }> {
  if (isLensProvider(runtime.provider)) {
    // Image search has no text query. Run one real search with a public sample image to confirm the key and quota.
    // (SerpAPI is checked the same way, so it also spends one search.)
    const matches = await runLensProvider(runtime.provider, runtime.apiKey, SAMPLE_IMAGE_URL, () => undefined);
    return {
      provider: runtimeLabel(runtime),
      query: "(image search with a public sample image)",
      resultCount: matches.length,
      sample: matches.slice(0, 5).map((entry) => {
        let host = "";
        try {
          host = new URL(entry.link ?? "").hostname;
        } catch {
          host = "invalid-url";
        }
        return { host, title: (entry.title ?? "").slice(0, 120) };
      }),
    };
  }
  const results = await runSearchQuery(query, runtime);
  return {
    provider: labelForSearchProvider(runtime.provider),
    query,
    resultCount: results.length,
    sample: results.slice(0, 5).map((entry) => {
      let host = "";
      try {
        host = new URL(entry.url).hostname;
      } catch {
        host = "invalid-url";
      }
      return { host, title: entry.title.slice(0, 120) };
    }),
  };
}

export function generateSearchQueries(brandName: string, assets: AssetForScan[]): string[] {
  const queries = new Set<string>();
  const brand = brandName.trim();
  const cleanTitle = (value: string): string => {
    let text = value
      .replace(/\.(jpe?g|png|webp|gif|avif|bmp)$/i, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\b\d{2,4}x\d{2,4}\b/gi, " ")
      .replace(/\b\d{2,4}x\b/gi, " ")
      .replace(/\b(copy|final|new|img|image|photo|product|main|front|back|detail|scaled|edited|download)\b/gi, " ")
      .replace(/\b\d{5,}\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (brand) {
      text = text
        .replace(new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), " ")
        .replace(/\s+/g, " ")
        .trim();
    }
    const words = text.split(/\s+/).filter(Boolean).slice(0, 9);
    return words.join(" ");
  };

  for (const asset of assets.slice(0, 3)) {
    if (queries.size >= 3) break;
    const title = cleanTitle(asset.title);
    if (title.length >= 3) {
      queries.add(`${brand} ${title}`.slice(0, 180));
    }
    const sku = (asset as AssetForScan & { sku?: string | null }).sku?.trim();
    if (sku && queries.size < 3 && !/^\d{6,}$/.test(sku)) {
      queries.add(`${brand} ${sku}`.slice(0, 180));
    }
    if (queries.size < 3 && asset.collection?.trim()) {
      queries.add(`${brand} ${asset.collection.trim()}`.slice(0, 180));
    }
  }
  if (queries.size === 0) {
    queries.add(`${brand} ${assets[0]?.asset_type?.replace(/_/g, " ") ?? "product"}`.trim());
  }
  return [...queries].slice(0, 3);
}

/* ------------------------- Google Lens (image search) ------------------------ */

const TRACKING_PARAM = /^(utm_[a-z]+|fbclid|gclid|msclkid|igshid|mc_cid|mc_eid|ref|ref_src|srsltid)$/i;

/**
 * Canonical key used to decide whether two result URLs are "the same URL":
 * lower-cased host without "www.", no fragment, no tracking parameters,
 * sorted query string and no trailing slash.
 */
export function normalizeUrlKey(value: string): string {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const params = [...url.searchParams.entries()]
      .filter(([name]) => !TRACKING_PARAM.test(name))
      .sort(([a], [b]) => a.localeCompare(b));
    const query = params.length ? "?" + params.map(([k, v]) => `${k}=${v}`).join("&") : "";
    const pathname = url.pathname.replace(/\/+$/, "") || "";
    return `${host}${pathname}${query}`;
  } catch {
    return value.trim().toLowerCase();
  }
}

interface LensMatch {
  /** Which provider returned this match. */
  via?: LensProviderKey;
  title?: string;
  link?: string;
  source?: string;
  thumbnail?: string;
  image?: string;
}

/** Every image-search provider sends a short-lived link to the protected image, so it needs a public base URL. */
export function lensAvailable(runtime: SearchRuntimeConfig | null | undefined): boolean {
  return Boolean(runtime && isLensProvider(runtime.provider) && config.publicBaseUrl);
}

const SAMPLE_IMAGE_URL = "https://upload.wikimedia.org/wikipedia/commons/8/8d/Golden_Gate_Bridge%2C_North_view.jpg";

/**
 * A provider failure. `lensExhausted` is true for quota, credit and key problems (401/402/403/429...), after which the
 * provider is skipped for a while and the next one in the chain is used.
 */
function lensApiError(label: string, status: number, text: string): AppError {
  const exhausted =
    [401, 402, 403, 429].includes(status) || /quota|credit|limit|exceeded|run out|billing|plan|api key|unauthori[sz]ed/i.test(text);
  return new AppError(502, "provider_unavailable", `${label} error: ${text.slice(0, 200)}.`, { lensExhausted: exhausted });
}

export function isLensExhaustedError(error: unknown): boolean {
  return error instanceof AppError && (error.details as { lensExhausted?: boolean } | undefined)?.lensExhausted === true;
}

async function lensRequest(label: string, url: string, init: RequestInit): Promise<{ response: Response; json: any }> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000) });
  } catch {
    throw new AppError(502, "provider_unavailable", `${label} could not be reached.`);
  }
  let json: any = null;
  try {
    json = await response.json();
  } catch {
    // handled by the caller
  }
  return { response, json };
}

const textOf = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Serper.dev: POST https://google.serper.dev/lens with {"url": <image url>} and an X-API-KEY header. */
async function fetchSerperMatches(imageUrl: string, apiKey: string): Promise<LensMatch[]> {
  const { response, json } = await lensRequest("Serper.dev (Google Lens)", "https://google.serper.dev/lens", {
    method: "POST",
    headers: { "X-API-KEY": apiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ url: imageUrl }),
  });
  if (!response.ok) {
    throw lensApiError("Serper.dev (Google Lens)", response.status, textOf(json?.message) ?? `HTTP ${response.status}`);
  }
  const list: any[] = [json?.organic, json?.visual_matches, json?.visualMatches, json?.results, json?.exact_matches]
    .filter(Array.isArray)
    .flat();
  return list.map((entry): LensMatch => ({
    title: textOf(entry?.title),
    link: textOf(entry?.link) ?? textOf(entry?.url),
    source: textOf(entry?.source),
    thumbnail: textOf(entry?.thumbnailUrl) ?? textOf(entry?.thumbnail),
    image: textOf(entry?.imageUrl) ?? textOf(entry?.image?.link) ?? textOf(entry?.image),
  }));
}

/** SearchAPI.io: GET https://www.searchapi.io/api/v1/search?engine=google_lens&url=... (one call, search_type=all). */
async function fetchSearchApiMatches(imageUrl: string, apiKey: string): Promise<LensMatch[]> {
  const params = new URLSearchParams({ engine: "google_lens", search_type: "all", url: imageUrl });
  const { response, json } = await lensRequest("SearchAPI.io (Google Lens)", `https://www.searchapi.io/api/v1/search?${params}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  const apiError = textOf(json?.error);
  if (!response.ok || apiError) {
    if (apiError && /no results|didn't return any results|hasn't returned any results/i.test(apiError)) return [];
    throw lensApiError("SearchAPI.io (Google Lens)", response.status, apiError ?? `HTTP ${response.status}`);
  }
  // visual_matches carry direct links; exact_matches and organic_results may carry google.com/goto redirects, which
  // resolveLensLink unwraps later.
  const list: any[] = [json?.exact_matches, json?.visual_matches, json?.organic_results].filter(Array.isArray).flat();
  return list.map((entry): LensMatch => ({
    title: textOf(entry?.title),
    link: textOf(entry?.link),
    source: textOf(entry?.source),
    thumbnail: textOf(entry?.thumbnail),
    image: textOf(entry?.image?.link) ?? textOf(entry?.image),
  }));
}

/** Runs one image search on one provider. SerpAPI needs two calls (visual + exact matches); the second is best-effort. */
async function runLensProvider(
  provider: LensProviderKey,
  apiKey: string,
  imageUrl: string,
  onWarning: (message: string) => void,
): Promise<LensMatch[]> {
  if (provider === "serper") return fetchSerperMatches(imageUrl, apiKey);
  if (provider === "searchapi") return fetchSearchApiMatches(imageUrl, apiKey);
  const matches = await fetchLensMatches(imageUrl, "visual_matches", apiKey);
  try {
    matches.push(...(await fetchLensMatches(imageUrl, "exact_matches", apiKey)));
  } catch (error) {
    onWarning(`SerpAPI exact_matches: ${error instanceof Error ? error.message.slice(0, 140) : "failed"}`);
  }
  return matches;
}

async function fetchLensMatches(imageUrl: string, type: string, apiKey: string): Promise<LensMatch[]> {
  const params = new URLSearchParams({ engine: "google_lens", url: imageUrl, type, api_key: apiKey });
  let response: Response;
  try {
    response = await fetch(`https://serpapi.com/search.json?${params}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new AppError(502, "provider_unavailable", "SerpAPI (Google Lens) could not be reached.");
  }
  let json: any = null;
  try {
    json = await response.json();
  } catch {
    // handled below
  }
  const apiError = typeof json?.error === "string" ? json.error : "";
  // SerpAPI reports "no results" as an error string; that is an empty set, not a failure.
  if (/hasn't returned any results|no results/i.test(apiError)) return [];
  if (!response.ok || apiError) {
    throw lensApiError("SerpAPI Google Lens", response.status, apiError || `HTTP ${response.status}`);
  }
  const key = type === "exact_matches" ? "exact_matches" : "visual_matches";
  return Array.isArray(json?.[key]) ? json[key] : [];
}

/**
 * Turns a Lens result link into the store's real URL. Google "goto" wrappers are unwrapped by reading the redirect
 * header only (the store page itself is not fetched here). Returns null when the link is a search-engine page that
 * cannot be resolved, because that is not a store selling anything.
 */
async function resolveLensLink(link: string | undefined): Promise<string | null> {
  if (!link) return null;
  let current = link;
  for (let hop = 0; hop < 4 && isSearchEngine(current); hop += 1) {
    const plain = plainRedirectTarget(current);
    if (plain) {
      current = plain;
      continue;
    }
    if (!isGoogleRedirect(current)) return null;
    try {
      const target = await assertPublicUrl(current);
      const response = await fetch(target, {
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
        headers: { "User-Agent": BOT_USER_AGENT },
      });
      const location = response.headers.get("location");
      if (!location) return null;
      current = new URL(location, target).toString();
    } catch {
      return null;
    }
  }
  return isSearchEngine(current) ? null : current;
}

/** How many assets are sent to the image-search provider at the same time. */
const LENS_ASSET_CONCURRENCY = 3;
/** Minimum inspection budget per asset, so a brand with many assets is not limited to the first one's matches. */
const LENS_MIN_RESULTS_PER_ASSET = 60;
/** Where the next run starts per brand, so assets left over by a time limit are searched first next time. */
const lensCursor = new Map<string, number>();

async function discoverViaLens(input: {
  tenantId: string;
  scanId: string;
  assets: ScannableAsset[];
  /** Image-search providers in the order they are tried for every asset. */
  providers: { provider: LensProviderKey; apiKey: string }[];
  limit: number;
  deadline: number;
  ownDomains: string[];
}): Promise<{ items: DiscoveredItem[]; matches: number; errors: string[]; imagesInspected: number }> {
  const errors: string[] = [];
  const seen = new Set<string>();
  const matches: LensMatch[] = [];

  // EVERY asset is searched. The search phase gets the first part of the time budget and the page-inspection phase
  // the rest. If the budget runs out before all assets were searched, the next run starts with the ones that were
  // left over, so no asset is starved.
  const startedAt = Date.now();
  const searchDeadline = startedAt + Math.floor((input.deadline - startedAt) * 0.6);
  const cursorKey = `${input.tenantId}:${input.assets[0]?.brand_id ?? ""}`;
  const start = input.assets.length > 0 ? (lensCursor.get(cursorKey) ?? 0) % input.assets.length : 0;
  const ordered = [...input.assets.slice(start), ...input.assets.slice(0, start)];
  const perAsset: LensMatch[][] = ordered.map(() => []);
  let searched = 0;
  let failedAssets = 0;
  let firstFailure: unknown = null;
  let nextIndex = 0;

  const announced = new Set<string>();
  const announce = (key: string, message: string): void => {
    if (announced.has(key)) return;
    announced.add(key);
    errors.push(message);
  };

  /** Resolves each match's link, drops the brand's own pages and keeps the rest for the asset. */
  const collect = async (position: number, fetched: LensMatch[], via: LensProviderKey): Promise<void> => {
    for (let i = 0; i < fetched.length; i += 6) {
      const chunk = fetched.slice(i, i + 6);
      const links = await Promise.all(chunk.map((match) => resolveLensLink(match.link)));
      chunk.forEach((match, n) => {
        const link = links[n];
        if (link && !isOwnedUrl(link, input.ownDomains)) perAsset[position].push({ ...match, link, via }); // the brand's own pages are never infringement
      });
    }
  };

  const searchAsset = async (position: number): Promise<void> => {
    const asset = ordered[position];
    const signedUrl = `${config.publicBaseUrl}/api/public/asset/${signDownload(asset.object_key, input.tenantId, "lens-search", 900)}.jpg`;
    // Assets imported from a web address are searched with that original, full-size public image: it works without a
    // stored copy and gives Google the best picture. The signed link to our own copy is the fallback.
    const sourceUrl = sourceImageUrl(asset.original_name);
    const imageUrls = sourceUrl ? [sourceUrl, signedUrl] : [signedUrl];
    let lastError: unknown = null;
    let succeeded = false;
    // Providers are tried in order. One that is exhausted (or rejects its key) is skipped for a cooldown period; any
    // other failure just moves this asset on to the next provider.
    for (const entry of input.providers) {
      if (providerIsExhausted(entry.provider)) continue;
      try {
        let fetched: LensMatch[] | null = null;
        let imageError: unknown = null;
        for (const imageUrl of imageUrls) {
          try {
            fetched = await runLensProvider(entry.provider, entry.apiKey, imageUrl, (message) =>
              errors.push(`${message} ("${asset.title.slice(0, 40)}")`),
            );
            break;
          } catch (error) {
            imageError = error;
            if (isLensExhaustedError(error)) throw error; // quota/key problem: the other image URL will not help
          }
        }
        if (!fetched) throw imageError;
        await collect(position, fetched, entry.provider);
        succeeded = true;
        // By default every provider is searched and the results are merged (duplicate pages are removed later), so
        // the scan finds as many matches as the providers can return between them.
        if (!config.lensUseAllProviders) return;
      } catch (error) {
        lastError = error;
        const reason = error instanceof Error ? error.message.slice(0, 140) : "failed";
        if (isLensExhaustedError(error)) {
          markProviderExhausted(entry.provider);
          announce(`${entry.provider}:exhausted`, `${labelForSearchProvider(entry.provider)} is exhausted or rejected its key (${reason}); the next provider is used.`);
        } else {
          announce(`${entry.provider}:failed`, `${labelForSearchProvider(entry.provider)} failed (${reason}); the next provider is used.`);
        }
      }
    }
    if (succeeded) return;
    throw lastError ?? new AppError(502, "provider_unavailable", "Every image-search provider is exhausted. Add credit or another provider key and try again.");
  };

  const worker = async (): Promise<void> => {
    while (nextIndex < ordered.length && Date.now() <= searchDeadline) {
      const position = nextIndex;
      nextIndex += 1;
      try {
        await searchAsset(position);
        searched += 1;
      } catch (error) {
        failedAssets += 1;
        firstFailure ??= error;
        errors.push(`Lens search failed for "${ordered[position].title.slice(0, 40)}": ${error instanceof Error ? error.message.slice(0, 140) : "failed"}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LENS_ASSET_CONCURRENCY, ordered.length) }, () => worker()));

  // Only a total failure aborts the scan (for example a bad API key); otherwise partial coverage is reported.
  if (searched === 0 && failedAssets > 0) throw firstFailure;
  const notReached = ordered.length - nextIndex;
  lensCursor.set(cursorKey, (start + nextIndex) % Math.max(1, input.assets.length));
  if (notReached > 0) {
    errors.push(`Time limit reached: ${nextIndex} of ${ordered.length} assets were searched. The remaining ${notReached} are searched first on the next run.`);
  }

  // Interleave the assets' matches (rank 1 of every asset, then rank 2, ...) so one asset with many matches cannot
  // use up the inspection limit before the others are looked at.
  const longest = perAsset.reduce((max, list) => Math.max(max, list.length), 0);
  for (let rank = 0; rank < longest; rank += 1) {
    for (const list of perAsset) {
      const match = list[rank];
      if (!match) continue;
      const key = match.link ? normalizeUrlKey(match.link) : match.image || match.thumbnail || match.title || "";
      if (!key || seen.has(key)) continue;
      seen.add(key);
      matches.push(match);
    }
  }
  // Each asset gets a fair share of the inspection budget, not just the first one.
  const inspectLimit = Math.min(1000, Math.max(input.limit, LENS_MIN_RESULTS_PER_ASSET * input.assets.length));

  const items: DiscoveredItem[] = [];
  let imagesInspected = 0;

  const inspectMatch = async (match: LensMatch): Promise<DiscoveredItem | null> => {
    if (!match.link) return null;
    let foundUrl: URL;
    try {
      foundUrl = new URL(match.link);
    } catch {
      return null;
    }
    if (!["http:", "https:"].includes(foundUrl.protocol)) return null;
    const imageCandidates = [match.image, match.thumbnail].filter((value): value is string => Boolean(value));
    for (const candidate of imageCandidates) {
      try {
        let image: { status: number; buffer: Buffer; finalUrl: string };
        const dataUri = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/i.exec(candidate);
        if (dataUri) {
          // Inline data: URIs are accepted too.
          const buffer = Buffer.from(dataUri[1], "base64");
          if (buffer.length === 0 || buffer.length > IMAGE_MAX_BYTES) continue;
          image = { status: 200, buffer, finalUrl: foundUrl.toString() };
        } else {
          image = await fetchPublic(candidate, {
            maxBytes: IMAGE_MAX_BYTES,
            timeoutMs: 15_000,
            accept: "image/webp,image/jpeg,image/png,image/*;q=0.8",
            userAgent: BOT_USER_AGENT,
          });
        }
        if (image.status >= 400) continue;
        imagesInspected += 1;
        const inspected = await inspectImage(image.buffer);
        const features = await extractFeatures(image.buffer);
        const key = `tenants/${input.tenantId}/scans/${input.scanId}/lens-${sha256(image.buffer).slice(0, 20)}.webp`;
        await saveBuffer(key, await makeWebCopy(image.buffer));
        return {
          foundUrl: foundUrl.toString(),
          domain: foundUrl.hostname,
          pageTitle: (match.title || match.source || foundUrl.hostname).slice(0, 240),
          imageUrl: image.finalUrl,
          imageObjectKey: key,
          isMock: false,
          providerRef: `lens:${input.scanId}:${sha256(foundUrl.toString()).slice(0, 12)}`,
          raw: {
            provider: "search",
            method: `${match.via ?? "serpapi"}_google_lens`,
            source: match.source ?? null,
            imageWidth: inspected.width,
            imageHeight: inspected.height,
            note: `Visual match returned by ${labelForSearchProvider(match.via ?? "serpapi")} for the protected asset image. Ranking and coverage are controlled by Google.`,
          },
          features,
        };
      } catch {
        continue;
      }
    }
    return null;
  };

  // Inspect candidates a few at a time so a large result set fits in the time budget.
  const CONCURRENCY = 6;
  for (let offset = 0; offset < matches.length; offset += CONCURRENCY) {
    if (items.length >= inspectLimit || Date.now() > input.deadline) break;
    const batch = matches.slice(offset, offset + CONCURRENCY);
    const results = await Promise.all(batch.map((match) => inspectMatch(match)));
    for (const item of results) {
      if (item && items.length < inspectLimit) items.push(item);
    }
  }
  return { items, matches: matches.length, errors, imagesInspected };
}

/* ------------------------------ page processing ---------------------------- */

async function fetchPage(url: string): Promise<{ ok: true; finalUrl: string; html: string; title: string; httpStatus: number } | { ok: false; error: string; httpStatus?: number }> {
  try {
    const response = await fetchPublic(url, {
      maxBytes: PAGE_MAX_BYTES,
      timeoutMs: 15_000,
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      userAgent: BOT_USER_AGENT,
    });
    if (response.status >= 400) return { ok: false, error: `Page returned HTTP ${response.status}.`, httpStatus: response.status };
    if (!/text\/html|application\/xhtml\+xml/i.test(response.contentType)) {
      return { ok: false, error: `Skipped non-HTML response (${response.contentType}).`, httpStatus: response.status };
    }
    const html = response.buffer.toString("utf8");
    const $ = load(html);
    const title =
      $('meta[property="og:title"]').attr("content")?.trim() ||
      $("title").first().text().replace(/\s+/g, " ").trim() ||
      new URL(response.finalUrl).hostname;
    return { ok: true, finalUrl: response.finalUrl, html, title: title.slice(0, 240), httpStatus: response.status };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Page fetch failed." };
  }
}

async function evaluatePageImages(
  tenantId: string,
  scanId: string,
  pageUrl: string,
  html: string,
  assets: ScannableAsset[],
  deadline: number,
): Promise<{
  chosen: { key: string; imageUrl: string; features: ImageFeatures; buffer: Buffer; httpStatus: number; contentType: string; score: number } | null;
  inspected: number;
  usable: number;
}> {
  const candidates = extractImageCandidates(html, pageUrl, 14);
  let inspected = 0;
  let usable = 0;
  let chosen: { key: string; imageUrl: string; features: ImageFeatures; buffer: Buffer; httpStatus: number; contentType: string; score: number } | null = null;
  let chosenScore = -1;

  for (const candidate of candidates.slice(0, 8)) {
    if (Date.now() > deadline) break;
    const imageRobots = await robotsForUrl(candidate.url);
    if (!robotsAllows(imageRobots, new URL(candidate.url).pathname)) continue;
    // Images are subresources of a page we are permitted to crawl. A short
    // fixed delay avoids hammering the image host without inheriting a page
    // crawl-delay that would make image comparison impractically slow.
    await politeWait(candidate.url, 200);
    let image;
    try {
      image = await fetchPublic(candidate.url, {
        maxBytes: IMAGE_MAX_BYTES,
        timeoutMs: 15_000,
        accept: "image/webp,image/jpeg,image/png,image/*;q=0.8",
        userAgent: BOT_USER_AGENT,
      });
    } catch {
      continue;
    }
    if (image.status >= 400) continue;
    inspected += 1;
    try {
      const inspectedImage = await inspectImage(image.buffer);
      if (
        Math.min(inspectedImage.width, inspectedImage.height) < MIN_IMAGE_SIDE ||
        inspectedImage.width * inspectedImage.height < MIN_IMAGE_AREA
      ) {
        continue;
      }
      const features = await extractFeatures(image.buffer);
      usable += 1;
      let best = 0;
      for (const asset of assets) {
        const comparison = comparePerceptual(asset.features, features);
        if (comparison.score > best) best = comparison.score;
      }
      if (best > chosenScore) {
        const extension = inspectedImage.format === "jpeg" ? "jpg" : inspectedImage.format;
        const key = `tenants/${tenantId}/scans/${scanId}/web-${sha256(image.buffer).slice(0, 20)}.${extension}`;
        chosenScore = best;
        chosen = {
          key,
          imageUrl: image.finalUrl,
          features,
          buffer: image.buffer,
          httpStatus: image.status,
          contentType: image.contentType,
          score: best,
        };
      }
    } catch {
      continue;
    }
  }

  if (chosen && chosen.score < MIN_DISCOVERY_SCORE) return { chosen: null, inspected, usable };
  if (chosen) {
    // Store a bounded WebP copy; the remote URL remains the canonical source.
    const stored = await makeWebCopy(chosen.buffer);
    const base = chosen.key.replace(/\.[a-z0-9]+$/i, "");
    chosen.buffer = stored;
    chosen.key = `${base}.webp`;
  }
  return { chosen, inspected, usable };
}

async function processPage(input: {
  tenantId: string;
  scanId: string;
  url: string;
  assets: ScannableAsset[];
  provider: "crawl" | "search";
  deadline: number;
}): Promise<{ item: DiscoveredItem | null; stats: PageStats; links: string[] }> {
  const { tenantId, scanId, url, assets, provider, deadline } = input;
  const policy = await robotsForUrl(url);
  if (!robotsAllows(policy, new URL(url).pathname)) {
    return {
      item: null,
      links: [],
      stats: { url, status: "skipped_robots", imagesInspected: 0, imagesUsable: 0, bestScore: null, error: policy.source === "unreachable" ? "robots.txt unavailable" : "disallowed by robots.txt" },
    };
  }
  if (policy.source === "denied") {
    return {
      item: null,
      links: [],
      stats: { url, status: "skipped_robots", imagesInspected: 0, imagesUsable: 0, bestScore: null, error: "robots.txt denied access" },
    };
  }

  await politeWait(url, policy.crawlDelayMs);
  const page = await fetchPage(url);
  if (!page.ok) {
    return {
      item: null,
      links: [],
      stats: { url, status: "failed", httpStatus: page.httpStatus, imagesInspected: 0, imagesUsable: 0, bestScore: null, error: page.error },
    };
  }

  const links = provider === "crawl" ? extractSameOriginLinks(page.html, page.finalUrl) : [];
  const evaluation = await evaluatePageImages(tenantId, scanId, page.finalUrl, page.html, assets, deadline);
  if (!evaluation.chosen) {
    return {
      item: null,
      links,
      stats: {
        url: page.finalUrl,
        status: "no_image",
        httpStatus: page.httpStatus,
        title: page.title,
        imagesInspected: evaluation.inspected,
        imagesUsable: evaluation.usable,
        bestScore: null,
      },
    };
  }

  await saveBuffer(evaluation.chosen.key, evaluation.chosen.buffer);
  const domain = new URL(page.finalUrl).hostname;
  const item: DiscoveredItem = {
    foundUrl: page.finalUrl,
    domain,
    pageTitle: page.title,
    imageUrl: evaluation.chosen.imageUrl,
    imageObjectKey: evaluation.chosen.key,
    isMock: false,
    providerRef: `${provider}:${scanId}:${sha256(page.finalUrl).slice(0, 12)}`,
    raw: {
      provider,
      method: provider === "search" ? "live_search_result_page" : "live_public_page_crawl",
      pageStatus: page.httpStatus,
      imageStatus: evaluation.chosen.httpStatus,
      imageContentType: evaluation.chosen.contentType,
      imagesInspected: evaluation.inspected,
      imagesUsable: evaluation.usable,
      bestScore: evaluation.chosen.score,
      storedCopy: "Normalised WebP copy (max 1600px); remote image URL and content type retained.",
      robots: policy.source,
      note:
        provider === "search"
          ? "Fetched a page returned by the configured search API and compared its images. Search ranking and coverage are controlled by the provider."
          : "Fetched a publicly accessible page from a user-supplied seed URL (same-origin links may be followed). robots.txt was checked.",
    },
    features: evaluation.chosen.features,
  };
  return {
    item,
    links,
    stats: {
      url: page.finalUrl,
      status: "fetched",
      httpStatus: page.httpStatus,
      title: page.title,
      imagesInspected: evaluation.inspected,
      imagesUsable: evaluation.usable,
      bestScore: evaluation.chosen.score,
    },
  };
}

/* -------------------------------- discovery ------------------------------- */

function coverageNote(input: {
  provider: "crawl" | "search";
  method?: "lens" | "search";
  assetCount?: number;
  pagesFetched: number;
  pagesRequested: number;
  items: number;
  queries: string[];
  seeds: string[];
  errors: string[];
  truncated: boolean;
  imagesInspected: number;
  imagesUsable: number;
  searchLabel?: string;
}): string {
  if (input.method === "lens") {
    const assets = input.assetCount ?? 0;
    return `Google Lens image search (Serper.dev, SearchAPI.io, SerpAPI in that order) for ${assets} protected asset${assets === 1 ? "" : "s"} returned ${input.items} usable visual match${input.items === 1 ? "" : "es"}. ${input.imagesInspected} candidate image${input.imagesInspected === 1 ? "" : "s"} inspected and ${input.imagesUsable} usable. No result pages were fetched. Search ranking and coverage are controlled by the provider; this is not internet-wide coverage.${input.truncated ? " The time limit was reached; the scan was partial." : ""}${input.errors.length > 0 ? ` ${input.errors.length} result/image issue(s) were recorded.` : ""}`;
  }
  const scope =
    input.provider === "search"
      ? `Live web search (${input.searchLabel ?? "configured provider"}) across ${input.queries.length} generated quer${input.queries.length === 1 ? "y" : "ies"}.`
      : `Live public-page crawl from ${input.seeds.length} seed URL${input.seeds.length === 1 ? "" : "s"}.`;
  const coverage =
    input.provider === "search"
      ? "Search results and ranking are controlled by the provider; this is not internet-wide coverage."
      : "Only pages reachable from those seeds (and same-origin links) were checked; this is not internet-wide coverage.";
  const imageDetail = input.provider === "search" || input.provider === "crawl" ? ` ${input.imagesInspected} image${input.imagesInspected === 1 ? "" : "s"} inspected and ${input.imagesUsable} usable.` : "";
  return `${scope} Fetched ${input.pagesFetched} page${input.pagesFetched === 1 ? "" : "s"} within a budget of ${input.pagesRequested} and produced ${input.items} comparable image result${input.items === 1 ? "" : "s"}. robots.txt was checked.${imageDetail} ${coverage}${input.truncated ? " The time limit was reached; the scan was partial." : ""}${input.errors.length > 0 ? ` ${input.errors.length} page/image error(s) were recorded.` : ""}`;
}

export async function discoverPublicWeb(input: {
  tenantId: string;
  scanId: string;
  provider: "crawl" | "search";
  assets: ScannableAsset[];
  brandName: string;
  /** Domains owned by the brand; results on them (and their subdomains) are skipped. */
  ownDomains?: string[];
  seedUrls?: string[];
  queries?: string[];
  maxPages: number;
  searchConfig?: SearchRuntimeConfig | null;
}): Promise<WebDiscoveryOutcome> {
  if (!config.enableOutboundFetch) {
    throw new AppError(403, "provider_unavailable", "Outbound fetching is disabled on this deployment.");
  }
  if (!config.liveDiscovery) {
    throw new AppError(403, "provider_unavailable", "Live web discovery is disabled on this deployment.");
  }

  const started = Date.now();
  const deadline = started + 60_000;
  const maxPages = Math.min(config.crawlMaxPages, Math.max(1, input.maxPages));
  const seeds = input.seedUrls ?? [];
  const searchRuntime = input.provider === "search" ? (input.searchConfig ?? envSearchConfig()) : null;
  let queries = input.queries?.filter((query) => query.trim().length > 0) ?? [];
  if (input.provider === "search") {
    if (!searchRuntime) {
      throw new AppError(503, "provider_unavailable", "Internet-wide search discovery is not configured. Connect a provider in Settings → Integrations or set SEARCH_PROVIDER and SEARCH_API_KEY.");
    }
    const imageOnly = isLensProvider(searchRuntime.provider);
    if (imageOnly) queries = [];
    else if (queries.length === 0) queries = generateSearchQueries(input.brandName, input.assets);
    if (!imageOnly && queries.length === 0) throw new AppError(400, "bad_request", "No search queries could be generated.");
  } else {
    if (seeds.length === 0) throw new AppError(400, "bad_request", "Provide at least one public seed URL to crawl.");
  }

  const items: DiscoveredItem[] = [];
  const pageStats: PageStats[] = [];
  const errors: string[] = [];
  let pagesAttempted = 0;
  let pagesFetched = 0;
  let pagesSkippedRobots = 0;
  let pagesFailed = 0;
  let imagesInspected = 0;
  let imagesUsable = 0;
  let truncated = false;
  let method: "lens" | "search" | undefined = input.provider === "search" ? "search" : undefined;
  const visited = new Set<string>();
  const queue: { url: string; depth: number }[] = [];

  if (input.provider === "crawl") {
    for (const seed of seeds.slice(0, 5)) {
      try {
        const normalized = new URL(seed).toString();
        if (isOwnedUrl(normalized, input.ownDomains ?? [])) {
          errors.push(`Seed skipped because it is on your own domain: ${new URL(normalized).hostname}`);
          continue;
        }
        if (!visited.has(normalized)) {
          visited.add(normalized);
          queue.push({ url: normalized, depth: 0 });
        }
      } catch {
        errors.push(`Invalid seed URL skipped: ${seed.slice(0, 200)}`);
      }
    }
  } else if (lensAvailable(searchRuntime)) {
    method = "lens";
    const lens = await discoverViaLens({
      tenantId: input.tenantId,
      scanId: input.scanId,
      assets: input.assets,
      providers: [searchRuntime as SearchRuntimeConfig, ...((searchRuntime as SearchRuntimeConfig).fallbacks ?? [])]
        .filter((entry): entry is SearchRuntimeConfig & { provider: LensProviderKey } => isLensProvider(entry.provider))
        .map((entry) => ({ provider: entry.provider, apiKey: entry.apiKey })),
      limit: config.lensMaxResults,
      // Scales with the number of assets (about 15 s each, 2 to 4 minutes) so that every asset gets searched.
      deadline: Date.now() + Math.min(240_000, Math.max(120_000, 15_000 * input.assets.length)),
      ownDomains: input.ownDomains ?? [],
    });
    items.push(...lens.items);
    imagesInspected += lens.imagesInspected;
    imagesUsable += lens.items.length;
    // Google Lens returns visual matches directly; no result pages are fetched.
    errors.push(...lens.errors);
    if (lens.items.length === 0) errors.push("The image search returned no usable visual matches for the protected asset(s).");
  } else {
    if (isLensProvider(searchRuntime?.provider)) {
      throw new AppError(
        503,
        "provider_unavailable",
        "Image search (Google Lens) needs PUBLIC_BASE_URL set to a public https URL that reaches this server (e.g. a cloudflared tunnel). Set it and restart the server.",
      );
    }
    const resultUrls: { url: string; title: string }[] = [];
    const seenResults = new Set<string>();
    for (const query of queries.slice(0, 5)) {
      if (Date.now() > deadline) {
        truncated = true;
        break;
      }
      let results: SearchResult[] = [];
      try {
        results = await runSearchQuery(query, searchRuntime as SearchRuntimeConfig);
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(502, "provider_unavailable", "Search discovery failed.");
      }
      for (const result of results) {
        if (resultUrls.length >= maxPages) break;
        let normalized: URL;
        try {
          normalized = new URL(result.url);
        } catch {
          continue;
        }
        if (!["http:", "https:"].includes(normalized.protocol)) continue;
        const key = normalized.toString();
        if (isOwnedUrl(key, input.ownDomains ?? [])) continue;
        if (seenResults.has(key) || visited.has(key)) continue;
        seenResults.add(key);
        resultUrls.push({ url: key, title: result.title });
      }
    }
    if (resultUrls.length === 0) {
      errors.push("The search provider returned no usable result URLs.");
    }
    for (const result of resultUrls) queue.push({ url: result.url, depth: 0 });
  }

  while (queue.length > 0 && pagesAttempted < maxPages) {
    if (Date.now() > deadline) {
      truncated = true;
      break;
    }
    const next = queue.shift() as { url: string; depth: number };
    pagesAttempted += 1;
    let outcome;
    try {
      outcome = await processPage({
        tenantId: input.tenantId,
        scanId: input.scanId,
        url: next.url,
        assets: input.assets,
        provider: input.provider,
        deadline,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Page processing failed.";
      errors.push(`${new URL(next.url).hostname}: ${message.slice(0, 200)}`);
      pagesFailed += 1;
      pageStats.push({ url: next.url, status: "failed", imagesInspected: 0, imagesUsable: 0, bestScore: null, error: message });
      continue;
    }
    pageStats.push(outcome.stats);
    imagesInspected += outcome.stats.imagesInspected;
    imagesUsable += outcome.stats.imagesUsable;
    if (outcome.stats.status === "skipped_robots") pagesSkippedRobots += 1;
    if (outcome.stats.status === "failed") pagesFailed += 1;
    if (outcome.stats.status === "fetched" || outcome.stats.status === "no_image") pagesFetched += 1;
    if (outcome.stats.error) errors.push(`${new URL(next.url).hostname}: ${outcome.stats.error.slice(0, 200)}`);
    if (outcome.item) items.push(outcome.item);
    if (input.provider === "crawl" && next.depth === 0 && Date.now() <= deadline) {
      for (const link of outcome.links) {
        if (queue.length + pagesAttempted >= maxPages) break;
        if (visited.has(link)) continue;
        visited.add(link);
        queue.push({ url: link, depth: 1 });
      }
    }
  }

  const coverage: WebCoverage = {
    provider: input.provider,
    queries,
    seedUrls: seeds,
    pagesRequested: maxPages,
    pagesAttempted,
    pagesFetched,
    pagesSkippedRobots,
    pagesFailed,
    imagesInspected,
    imagesUsable,
    matchesFound: items.length,
    method,
    durationMs: Date.now() - started,
    truncated,
    errors: errors.slice(0, 8),
    note: coverageNote({
      provider: input.provider,
      method,
      assetCount: input.assets.length,
      pagesFetched,
      pagesRequested: maxPages,
      items: items.length,
      queries,
      seeds,
      errors,
      truncated,
      imagesInspected,
      imagesUsable,
      searchLabel: searchRuntime ? runtimeLabel(searchRuntime) : undefined,
    }),
  };
  return { items, coverage, pageStats };
}
