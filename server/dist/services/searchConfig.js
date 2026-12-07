"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveSearchConfig = resolveSearchConfig;
exports.clearSearchIntegration = clearSearchIntegration;
exports.saveSearchIntegration = saveSearchIntegration;
const config_1 = require("../config");
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const secrets_1 = require("../lib/secrets");
const webDiscovery_1 = require("./webDiscovery");
function noneResult(message) {
    return {
        runtime: null,
        source: "none",
        provider: "none",
        engineId: "",
        keyConfigured: false,
        keyError: false,
        updatedAt: null,
        label: "not configured",
        available: false,
        message,
    };
}
async function resolveSavedSearchConfig(tenantId) {
    const row = await (0, db_1.get)("SELECT * FROM search_integrations WHERE tenant_id = ?", tenantId);
    if (row) {
        if (row.provider === "none") {
            return {
                ...noneResult("The organization has explicitly disabled search discovery."),
                source: "tenant",
                updatedAt: row.updated_at,
            };
        }
        const engineId = row.engine_id ?? "";
        const key = (0, secrets_1.decryptSecret)(row.api_key_encrypted);
        if (!key) {
            return {
                ...noneResult(row.api_key_encrypted
                    ? "The stored search API key cannot be decrypted. Re-enter it after a secret change."
                    : "Enter a search API key to activate this provider."),
                source: "tenant",
                provider: row.provider,
                engineId,
                keyConfigured: false,
                keyError: Boolean(row.api_key_encrypted),
                updatedAt: row.updated_at,
                label: (0, webDiscovery_1.labelForSearchProvider)(row.provider),
            };
        }
        if (row.provider === "google_cse" && !engineId.trim()) {
            return {
                ...noneResult("Google Programmable Search requires a Search Engine ID (cx)."),
                source: "tenant",
                provider: row.provider,
                engineId,
                keyConfigured: true,
                updatedAt: row.updated_at,
                label: (0, webDiscovery_1.labelForSearchProvider)(row.provider),
            };
        }
        const runtime = {
            provider: row.provider,
            apiKey: key,
            engineId,
            market: config_1.config.searchMarket,
            resultLimit: config_1.config.searchResultLimit,
            source: "tenant",
        };
        return {
            runtime,
            source: "tenant",
            provider: row.provider,
            engineId,
            keyConfigured: true,
            keyError: false,
            updatedAt: row.updated_at,
            label: (0, webDiscovery_1.labelForSearchProvider)(row.provider),
            available: true,
            message: "Search API credentials are configured for this organization.",
        };
    }
    const platform = (0, webDiscovery_1.envSearchConfig)();
    if (platform) {
        return {
            runtime: platform,
            source: "platform",
            provider: platform.provider,
            engineId: platform.engineId,
            keyConfigured: true,
            keyError: false,
            updatedAt: null,
            label: (0, webDiscovery_1.labelForSearchProvider)(platform.provider),
            available: true,
            message: "Using the platform-level search API configuration.",
        };
    }
    return noneResult("No search API is configured. Choose a provider and enter an API key below, or use live public-page crawl without a key.");
}
/**
 * What a scan actually uses. When SERPER_API_KEY and/or SEARCHAPI_API_KEY are set, Serper.dev and SearchAPI.io are tried
 * first and the organization's (or platform's) SerpAPI configuration becomes the last fallback. An organization that
 * explicitly disabled search stays disabled.
 */
async function resolveSearchConfig(tenantId) {
    const saved = await resolveSavedSearchConfig(tenantId);
    if (saved.source === "tenant" && saved.provider === "none")
        return saved;
    const chain = (0, webDiscovery_1.withLensChain)(saved.runtime);
    if (!chain || chain === saved.runtime)
        return saved;
    return {
        ...saved,
        runtime: chain,
        label: (0, webDiscovery_1.runtimeLabel)(chain),
        available: true,
        message: `Image search runs ${(0, webDiscovery_1.runtimeLabel)(chain)} in that order. A provider is skipped while its quota is exhausted.`,
    };
}
async function clearSearchIntegration(tenantId) {
    await (0, db_1.run)("DELETE FROM search_integrations WHERE tenant_id = ?", tenantId);
    return resolveSearchConfig(tenantId);
}
async function saveSearchIntegration(tenantId, userId, input) {
    const provider = input.provider;
    if (!["none", "bing", "serpapi", "google_cse"].includes(provider)) {
        throw (0, errors_1.badRequest)("Unknown search provider.");
    }
    const timestamp = (0, crypto_1.nowIso)();
    if (provider === "none") {
        await (0, db_1.run)(`INSERT INTO search_integrations (tenant_id, provider, api_key_encrypted, engine_id, updated_by, created_at, updated_at)
       VALUES (?, 'none', NULL, NULL, ?, ?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET
         provider = 'none', api_key_encrypted = NULL, engine_id = NULL,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`, tenantId, userId, timestamp, timestamp);
        return resolveSearchConfig(tenantId);
    }
    const existing = await (0, db_1.get)("SELECT * FROM search_integrations WHERE tenant_id = ?", tenantId);
    const submittedKey = (input.apiKey ?? "").trim();
    let encryptedKey = null;
    if (submittedKey) {
        encryptedKey = (0, secrets_1.encryptSecret)(submittedKey);
    }
    else if (existing && existing.provider === provider && existing.api_key_encrypted) {
        encryptedKey = existing.api_key_encrypted;
    }
    if (!encryptedKey) {
        throw (0, errors_1.badRequest)("Enter the search provider API key. It is stored encrypted and is never returned by the API.");
    }
    const engineId = (input.engineId ?? "").trim();
    if (provider === "google_cse" && !engineId) {
        throw (0, errors_1.badRequest)("Google Programmable Search requires a Search Engine ID (cx).");
    }
    await (0, db_1.run)(`INSERT INTO search_integrations (tenant_id, provider, api_key_encrypted, engine_id, updated_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       provider = excluded.provider,
       api_key_encrypted = excluded.api_key_encrypted,
       engine_id = excluded.engine_id,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`, tenantId, provider, encryptedKey, engineId || null, userId, timestamp, timestamp);
    return resolveSearchConfig(tenantId);
}
//# sourceMappingURL=searchConfig.js.map