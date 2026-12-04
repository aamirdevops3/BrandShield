import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../config";
import {
  extractImageCandidates,
  extractSameOriginLinks,
  generateSearchQueries,
  isLensExhaustedError,
  labelForSearchProvider,
  liveDiscoveryStatus,
  parseRobots,
  robotsAllows,
  markProviderExhausted,
  providerIsExhausted,
  resetProviderExhaustion,
  searchIsConfigured,
  testSearchProvider,
  withLensChain,
  type SearchRuntimeConfig,
} from "../services/webDiscovery";
import type { AssetForScan } from "../services/discovery";

describe("robots.txt handling", () => {
  it("uses the specific BrandShield group over the wildcard group", () => {
    const policy = parseRobots(`
User-agent: *
Disallow: /
Crawl-delay: 9

User-agent: BrandShieldBot
Disallow: /private
Allow: /private/public
Crawl-delay: 1
`);
    expect(robotsAllows(policy, "/products/linen")).toBe(true);
    expect(robotsAllows(policy, "/private/secret")).toBe(false);
    expect(robotsAllows(policy, "/private/public/photo.jpg")).toBe(true);
    expect(policy.crawlDelayMs).toBe(1000);
  });

  it("supports wildcard and end-anchored rules with longest-match precedence", () => {
    const policy = parseRobots(`
User-agent: *
Disallow: /*.pdf$
Disallow: /search
Allow: /search/products
Disallow: /*?sort=
`);
    expect(robotsAllows(policy, "/catalogue/file.pdf")).toBe(false);
    expect(robotsAllows(policy, "/catalogue/file.pdf?download=1")).toBe(true);
    expect(robotsAllows(policy, "/search")).toBe(false);
    expect(robotsAllows(policy, "/search/products/linen")).toBe(true);
    expect(robotsAllows(policy, "/products?sort=price")).toBe(false);
    expect(robotsAllows(policy, "/products")).toBe(true);
  });

  it("allows everything for an empty policy", () => {
    const policy = parseRobots("");
    expect(robotsAllows(policy, "/anything")).toBe(true);
  });
});

describe("HTML extraction", () => {
  const html = `<!doctype html><html><head>
    <title> Vintage linen dress </title>
    <meta property="og:image" content="//cdn.example.test/og/linen.jpg" />
  </head><body>
    <img src="/images/product-main.jpg" width="900" height="1200" alt="dress" />
    <img data-src="/images/lazy.jpg" src="/images/placeholder.gif" />
    <img srcset="/images/small.jpg 320w, /images/large.jpg 1200w" src="/images/fallback.jpg" />
    <img src="/images/icon-sprite.svg" />
    <img src="/images/tracking-pixel.png" width="1" height="1" />
    <img src="data:image/png;base64,AAAA" />
    <a href="/products/other">other</a>
    <a href="/account/login">login</a>
    <a href="https://other.example/item">external</a>
    <a href="/files/catalogue.pdf">PDF</a>
  </body></html>`;

  it("prioritises og:image and finds relative, lazy and srcset images", () => {
    const candidates = extractImageCandidates(html, "https://shop.example/products/dress");
    const urls = candidates.map((candidate) => candidate.url);
    expect(urls).toContain("https://cdn.example.test/og/linen.jpg");
    expect(urls).toContain("https://shop.example/images/product-main.jpg");
    expect(urls).toContain("https://shop.example/images/lazy.jpg");
    expect(urls).toContain("https://shop.example/images/fallback.jpg");
    expect(candidates.find((candidate) => candidate.url.endsWith("product-main.jpg"))?.score).toBeGreaterThan(100_000);
    expect(urls.some((url) => url.endsWith(".svg"))).toBe(false);
    expect(urls.some((url) => url.includes("tracking-pixel"))).toBe(false);
    expect(urls.some((url) => url.startsWith("data:"))).toBe(false);
  });

  it("follows only same-origin, non-login, non-asset links", () => {
    const links = extractSameOriginLinks(html, "https://shop.example/products/dress");
    expect(links).toContain("https://shop.example/products/other");
    expect(links).not.toContain("https://shop.example/account/login");
    expect(links).not.toContain("https://other.example/item");
    expect(links).not.toContain("https://shop.example/files/catalogue.pdf");
  });
});

describe("search query generation", () => {
  const asset = (title: string, sku?: string, collection?: string): AssetForScan =>
    ({
      id: "ast_test",
      brand_id: "brd_test",
      title,
      asset_type: "product_photo",
      sku: sku ?? null,
      collection: collection ?? null,
      dhash: "0000000000000000",
      ahash: "0000000000000000",
      avg_color: "#ffffff",
      width: 1000,
      height: 1000,
      object_key: "test.jpg",
      thumb_key: "test.webp",
    }) as AssetForScan;

  it("builds brand + title and brand + SKU queries without exceeding three", () => {
    const queries = generateSearchQueries("Aster & Row", [
      asset("Linen Overshirt", "AR-LIN-014", "SS26 Atelier"),
      asset("Bloom Print", "AR-PRT-004"),
    ]);
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.length).toBeLessThanOrEqual(3);
    expect(queries[0]).toContain("Aster & Row");
    expect(queries[0]).toContain("Linen Overshirt");
    expect(queries.some((query) => query.includes("AR-LIN-014"))).toBe(true);
  });

  it("cleans raw image filenames instead of searching for them verbatim", () => {
    const queries = generateSearchQueries("BabyBoo Fashion", [
      asset("nefertiti-maxi-dress-plum-brown-dress-xs-babyboo-fashion-1215705161_600x"),
    ]);
    const query = queries[0].toLowerCase();
    expect(query).toContain("babyboo fashion");
    expect(query).toContain("nefertiti");
    expect(query).toContain("maxi dress");
    expect(query).not.toContain("1215705161");
    expect(query).not.toContain("600x");
    expect(query.length).toBeLessThan(181);
  });

  it("does not claim a search provider is configured without credentials", () => {
    expect(searchIsConfigured()).toBe(false);
  });
});

describe("normalizeUrlKey", () => {
  it("treats tracking params, www, fragments and trailing slashes as the same URL", async () => {
    const { normalizeUrlKey } = await import("./webDiscovery");
    const a = normalizeUrlKey("https://www.Shop.com/p/1/?utm_source=x&b=2&a=1#top");
    const b = normalizeUrlKey("https://shop.com/p/1?a=1&b=2&fbclid=zzz");
    expect(a).toBe(b);
    expect(normalizeUrlKey("https://shop.com/p/2")).not.toBe(a);
  });
});


describe("Image search chain: Serper.dev, SearchAPI.io, then SerpAPI", () => {
  const serp: SearchRuntimeConfig = {
    provider: "serpapi",
    apiKey: "serp-key",
    engineId: "",
    market: "en-GB",
    resultLimit: 10,
    source: "tenant",
  };
  const original = { serper: config.serperApiKey, searchapi: config.searchApiIoKey };

  afterEach(() => {
    config.serperApiKey = original.serper;
    config.searchApiIoKey = original.searchapi;
    resetProviderExhaustion();
    vi.unstubAllGlobals();
  });

  it("leaves the configured provider alone when no Serper/SearchAPI key is set", () => {
    config.serperApiKey = "";
    config.searchApiIoKey = "";
    expect(withLensChain(serp)).toBe(serp);
    expect(withLensChain(null)).toBeNull();
  });

  it("orders Serper.dev, SearchAPI.io, then SerpAPI", () => {
    config.serperApiKey = "serper-key";
    config.searchApiIoKey = "searchapi-key";
    const runtime = withLensChain(serp)!;
    expect(runtime.provider).toBe("serper");
    expect(runtime.apiKey).toBe("serper-key");
    expect(runtime.fallbacks?.map((entry) => entry.provider)).toEqual(["searchapi", "serpapi"]);
    expect(withLensChain(runtime)).toBe(runtime);
    expect(liveDiscoveryStatus(runtime)).toMatchObject({ searchMode: "lens", searchProvider: "serper" });
    expect(labelForSearchProvider("searchapi")).toBe("SearchAPI.io (Google Lens)");
  });

  it("uses SearchAPI.io first when only its key is set, and works without SerpAPI", () => {
    config.serperApiKey = "";
    config.searchApiIoKey = "searchapi-key";
    const runtime = withLensChain(null)!;
    expect(runtime.provider).toBe("searchapi");
    expect(runtime.fallbacks).toEqual([]);
  });

  it("tracks exhausted providers for a cooldown", () => {
    expect(providerIsExhausted("serper")).toBe(false);
    markProviderExhausted("serper");
    expect(providerIsExhausted("serper")).toBe(true);
    expect(providerIsExhausted("searchapi")).toBe(false);
    resetProviderExhaustion();
    expect(providerIsExhausted("serper")).toBe(false);
  });

  it("flags quota and key failures as exhausted", async () => {
    config.serperApiKey = "serper-key";
    const runtime = withLensChain(null)!;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "Not enough credits" }), { status: 400 })));
    const error = await testSearchProvider(runtime, "x").catch((e) => e);
    expect(isLensExhaustedError(error)).toBe(true);
  });

  it("calls Serper.dev's lens endpoint with the image URL and the key header", async () => {
    config.serperApiKey = "serper-key";
    const runtime = withLensChain(null)!;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ organic: [{ title: "Copy", link: "https://shop.example/p/1", imageUrl: "https://img.example/1.jpg" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await testSearchProvider(runtime, "x");
    expect(result.resultCount).toBe(1);
    expect(result.sample[0].host).toBe("shop.example");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://google.serper.dev/lens");
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("serper-key");
    expect(JSON.parse(String(init.body)).url).toMatch(/^https:\/\//);
  });

  it("calls SearchAPI.io's google_lens engine and reads visual and exact matches", async () => {
    config.serperApiKey = "";
    config.searchApiIoKey = "searchapi-key";
    const runtime = withLensChain(null)!;
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          visual_matches: [{ title: "A", link: "https://a.example/x", image: { link: "https://a.example/x.jpg" } }],
          exact_matches: [{ title: "B", link: "https://b.example/y" }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await testSearchProvider(runtime, "x");
    expect(result.resultCount).toBe(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("https://www.searchapi.io/api/v1/search?");
    expect(url).toContain("engine=google_lens");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer searchapi-key");
  });
});
