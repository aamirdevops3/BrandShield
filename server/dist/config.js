"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TENANT_HEADER = exports.CSRF_HEADER = exports.COOKIE_NAME = exports.config = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
const node_path_1 = __importDefault(require("node:path"));
// The API may be launched from the repository root (Docker/direct node) or the
// server workspace (npm workspace scripts). Load the nearest .env first, then
// the repository-root .env as a fallback. Existing process env always wins.
dotenv_1.default.config({ path: node_path_1.default.resolve(process.cwd(), ".env") });
if (node_path_1.default.basename(process.cwd()) === "server") {
    dotenv_1.default.config({ path: node_path_1.default.resolve(process.cwd(), "..", ".env") });
}
const env = process.env;
function bool(value, fallback) {
    if (value === undefined || value === "")
        return fallback;
    return value === "1" || value.toLowerCase() === "true";
}
function int(value, fallback) {
    const parsed = Number.parseInt(value ?? "", 10);
    return Number.isFinite(parsed) ? parsed : fallback;
}
const isProd = env.NODE_ENV === "production";
const SEARCH_PROVIDERS = ["none", "bing", "serpapi", "google_cse"];
const configuredSearchProvider = SEARCH_PROVIDERS.includes(env.SEARCH_PROVIDER ?? "")
    ? (env.SEARCH_PROVIDER ?? "none").toLowerCase()
    : "none";
const DEFAULT_SESSION_SECRET = "dev-only-change-me-please-32-chars-minimum";
const sessionSecret = env.SESSION_SECRET ?? DEFAULT_SESSION_SECRET;
if (isProd && (sessionSecret === DEFAULT_SESSION_SECRET || sessionSecret.length < 32)) {
    throw new Error("SESSION_SECRET must be a unique random value of at least 32 characters in production. Refusing to start with the demo default.");
}
const isTestEnv = env.NODE_ENV === "test" || env.VITEST === "true";
exports.config = {
    env: env.NODE_ENV ?? "development",
    isProd,
    isTest: isTestEnv,
    // Single-company mode hides the multi-tenant SaaS surface (registration, plans,
    // billing, platform console, org switching) and exposes two roles: Admin and User.
    // Set SINGLE_COMPANY=false to restore the SaaS behaviour. Defaults to off in tests.
    singleCompany: bool(env.SINGLE_COMPANY, !isTestEnv),
    companyName: (env.COMPANY_NAME ?? "BABYBOO FASHION").trim() || "BABYBOO FASHION",
    // Default administrator created on first start of an empty single-company install.
    // The password can (and should) be changed after signing in.
    adminUsername: (env.ADMIN_USERNAME ?? "Admin").trim() || "Admin",
    adminPassword: env.ADMIN_PASSWORD ?? "Admin",
    port: int(env.PORT, 4000),
    appOrigin: env.APP_ORIGIN ?? (isProd ? "http://localhost:4000" : "http://localhost:5173"),
    dbPath: env.DB_PATH ?? node_path_1.default.resolve(process.cwd(), "data/brandshield.db"),
    storageDir: node_path_1.default.resolve(env.STORAGE_DIR ?? node_path_1.default.join(process.cwd(), "storage")),
    sessionSecret,
    sessionTtlDays: int(env.SESSION_TTL_DAYS, 7),
    mockDiscovery: bool(env.MOCK_DISCOVERY, true),
    // Automatic monitoring: every brand's ready assets are searched on the configured search provider (Google Lens)
    // on this interval. Each run is a normal scan (same code as a manual scan) with every asset included.
    autoScanEnabled: bool(env.AUTO_SCAN_ENABLED, !isTestEnv),
    autoScanIntervalMinutes: Math.min(1440, Math.max(1, int(env.AUTO_SCAN_INTERVAL_MINUTES, 5))),
    // Assets searched per automatic run. Each asset costs 2 provider searches, and every run continues with the next
    // batch, so the whole catalogue is covered over time (catalogue size / batch size runs per full cycle).
    autoScanBatchSize: Math.min(200, Math.max(1, int(env.AUTO_SCAN_BATCH_SIZE, 10))),
    liveDiscovery: bool(env.ENABLE_LIVE_DISCOVERY, true),
    crawlMaxPages: Math.min(20, Math.max(1, int(env.CRAWL_MAX_PAGES, 20))),
    crawlDefaultPages: Math.min(20, Math.max(1, int(env.CRAWL_DEFAULT_PAGES, 20))),
    // The ONE similarity rule for the whole app (0-100). A live scan result is only kept, shown for review or turned
    // into a takedown request when it scores at least this against a protected asset. Default 100 = exact matches only.
    // Everything below it is discarded. (Floor of 75 so a typo cannot flood Detection Review with lookalikes.)
    matchMinScore: Math.min(100, Math.max(75, int(env.MATCH_MIN_SCORE ?? env.MIN_SIMILARITY, 100))),
    searchProvider: configuredSearchProvider,
    searchApiKey: env.SEARCH_API_KEY ?? "",
    searchEngineId: env.SEARCH_ENGINE_ID ?? "",
    searchMarket: env.SEARCH_MARKET ?? "en-GB",
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, ""),
    // Image search (Google Lens) providers, tried in this order for every scan: Serper.dev (SERPER_API_KEY), then
    // SearchAPI.io (SEARCHAPI_API_KEY), then SerpAPI (SEARCH_PROVIDER=serpapi + SEARCH_API_KEY, or the key saved in
    // Settings). A provider is only skipped for a while after it reports its quota exhausted or rejects its key.
    serperApiKey: (env.SERPER_API_KEY ?? "").trim(),
    searchApiIoKey: (env.SEARCHAPI_API_KEY ?? "").trim(),
    // How long an exhausted provider is skipped before it is tried again.
    lensProviderCooldownMinutes: Math.min(1440, Math.max(1, int(env.LENS_PROVIDER_COOLDOWN_MINUTES, 60))),
    // Comma-separated domains owned by the brand (for example "babyboofashion.com"). Live scans skip them,
    // including their subdomains, so the brand's own pages are never reported as infringement.
    ownDomains: (env.OWN_DOMAINS ?? "")
        .split(",")
        .map((entry) => entry
        .trim()
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, "")
        .replace(/^\*\./, "")
        .replace(/^www\./, "")
        .replace(/[/?#].*$/, ""))
        .filter(Boolean),
    lensMaxResults: Math.min(600, Math.max(5, int(env.LENS_MAX_RESULTS, 300))),
    // Search every configured Lens provider for each asset and merge the results (costs one query per provider per asset).
    lensUseAllProviders: bool(env.LENS_USE_ALL_PROVIDERS, true),
    // Second-stage picture comparison for results that pass the fingerprint score (see lib/structural.ts).
    verifyStructure: bool(env.VERIFY_STRUCTURE, true),
    searchResultLimit: Math.min(20, Math.max(1, int(env.SEARCH_RESULT_LIMIT, 10))),
    emailAdapter: (env.EMAIL_ADAPTER ?? "outbox"),
    // SMTP transport, used only to email takedown requests to REQUEST_EMAIL_TO.
    smtpHost: (env.SMTP_HOST ?? "").trim(),
    smtpPort: int(env.SMTP_PORT, 465),
    smtpSecure: bool(env.SMTP_SECURE, true),
    smtpUser: (env.SMTP_USER ?? "").trim(),
    smtpPass: env.SMTP_PASS ?? "",
    smtpFrom: ((env.SMTP_FROM ?? "").trim() || (env.SMTP_USER ?? "").trim()),
    // Fixed recipient. Never taken from the browser, so the endpoint cannot be used as a mail relay.
    requestEmailTo: (env.REQUEST_EMAIL_TO ?? "").trim(),
    // Google Form that every takedown request is submitted to automatically (set TAKEDOWN_FORM_ENABLED=false to stop).
    takedownFormEnabled: bool(env.TAKEDOWN_FORM_ENABLED, true),
    takedownFormId: (env.TAKEDOWN_FORM_ID ?? "1FAIpQLSfjmlc9n-e__H6YUDnX_7qzyAhcuY2lccf34bklqSxyxxtS1g").trim(),
    takedownFormEntries: {
        brandName: (env.TAKEDOWN_FORM_ENTRY_BRAND ?? "631548922").trim(),
        productUrl: (env.TAKEDOWN_FORM_ENTRY_PRODUCT_URL ?? "1000000").trim(),
        takedownUrl: (env.TAKEDOWN_FORM_ENTRY_TAKEDOWN_URL ?? "1000002").trim(),
        description: (env.TAKEDOWN_FORM_ENTRY_DESCRIPTION ?? "1000005").trim(),
    },
    enableOutboundFetch: bool(env.ENABLE_OUTBOUND_FETCH, true),
    serveWeb: bool(env.SERVE_WEB, true),
    webDist: node_path_1.default.resolve(__dirname, "../../web/dist"),
    isDemo: env.DEMO_MODE ? bool(env.DEMO_MODE, true) : !isProd,
};
exports.COOKIE_NAME = "bs_session";
exports.CSRF_HEADER = "x-csrf";
exports.TENANT_HEADER = "x-tenant-id";
//# sourceMappingURL=config.js.map