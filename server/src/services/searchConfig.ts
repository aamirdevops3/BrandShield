import { config } from "../config";
import { get, run } from "../db";
import { nowIso } from "../lib/crypto";
import { badRequest } from "../lib/errors";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import {
  envSearchConfig,
  labelForSearchProvider,
  runtimeLabel,
  withLensChain,
  type SearchProviderKey,
  type SearchRuntimeConfig,
} from "./webDiscovery";

export type SearchProviderSelection = "none" | SearchProviderKey;

interface SearchIntegrationRow {
  tenant_id: string;
  provider: SearchProviderSelection;
  api_key_encrypted: string | null;
  engine_id: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedSearchConfig {
  runtime: SearchRuntimeConfig | null;
  source: "tenant" | "platform" | "none";
  provider: SearchProviderSelection;
  engineId: string;
  keyConfigured: boolean;
  keyError: boolean;
  updatedAt: string | null;
  label: string;
  available: boolean;
  message: string;
}

function noneResult(message: string): ResolvedSearchConfig {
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

async function resolveSavedSearchConfig(tenantId: string): Promise<ResolvedSearchConfig> {
  const row = await get<SearchIntegrationRow>("SELECT * FROM search_integrations WHERE tenant_id = ?", tenantId);
  if (row) {
    if (row.provider === "none") {
      return {
        ...noneResult("The organization has explicitly disabled search discovery."),
        source: "tenant",
        updatedAt: row.updated_at,
      };
    }
    const engineId = row.engine_id ?? "";
    const key = decryptSecret(row.api_key_encrypted);
    if (!key) {
      return {
        ...noneResult(
          row.api_key_encrypted
            ? "The stored search API key cannot be decrypted. Re-enter it after a secret change."
            : "Enter a search API key to activate this provider.",
        ),
        source: "tenant",
        provider: row.provider,
        engineId,
        keyConfigured: false,
        keyError: Boolean(row.api_key_encrypted),
        updatedAt: row.updated_at,
        label: labelForSearchProvider(row.provider),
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
        label: labelForSearchProvider(row.provider),
      };
    }
    const runtime: SearchRuntimeConfig = {
      provider: row.provider as SearchProviderKey,
      apiKey: key,
      engineId,
      market: config.searchMarket,
      resultLimit: config.searchResultLimit,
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
      label: labelForSearchProvider(row.provider),
      available: true,
      message: "Search API credentials are configured for this organization.",
    };
  }

  const platform = envSearchConfig();
  if (platform) {
    return {
      runtime: platform,
      source: "platform",
      provider: platform.provider,
      engineId: platform.engineId,
      keyConfigured: true,
      keyError: false,
      updatedAt: null,
      label: labelForSearchProvider(platform.provider),
      available: true,
      message: "Using the platform-level search API configuration.",
    };
  }
  return noneResult(
    "No search API is configured. Choose a provider and enter an API key below, or use live public-page crawl without a key.",
  );
}

/**
 * What a scan actually uses. When SERPER_API_KEY and/or SEARCHAPI_API_KEY are set, Serper.dev and SearchAPI.io are tried
 * first and the organization's (or platform's) SerpAPI configuration becomes the last fallback. An organization that
 * explicitly disabled search stays disabled.
 */
export async function resolveSearchConfig(tenantId: string): Promise<ResolvedSearchConfig> {
  const saved = await resolveSavedSearchConfig(tenantId);
  if (saved.source === "tenant" && saved.provider === "none") return saved;
  const chain = withLensChain(saved.runtime);
  if (!chain || chain === saved.runtime) return saved;
  return {
    ...saved,
    runtime: chain,
    label: runtimeLabel(chain),
    available: true,
    message: `Image search runs ${runtimeLabel(chain)} in that order. A provider is skipped while its quota is exhausted.`,
  };
}

export async function clearSearchIntegration(tenantId: string): Promise<ResolvedSearchConfig> {
  await run("DELETE FROM search_integrations WHERE tenant_id = ?", tenantId);
  return resolveSearchConfig(tenantId);
}

export async function saveSearchIntegration(
  tenantId: string,
  userId: string,
  input: { provider: SearchProviderSelection; apiKey?: string; engineId?: string },
): Promise<ResolvedSearchConfig> {
  const provider = input.provider;
  if (!["none", "bing", "serpapi", "google_cse"].includes(provider)) {
    throw badRequest("Unknown search provider.");
  }
  const timestamp = nowIso();
  if (provider === "none") {
    await run(
      `INSERT INTO search_integrations (tenant_id, provider, api_key_encrypted, engine_id, updated_by, created_at, updated_at)
       VALUES (?, 'none', NULL, NULL, ?, ?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET
         provider = 'none', api_key_encrypted = NULL, engine_id = NULL,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      tenantId,
      userId,
      timestamp,
      timestamp,
    );
    return resolveSearchConfig(tenantId);
  }

  const existing = await get<SearchIntegrationRow>("SELECT * FROM search_integrations WHERE tenant_id = ?", tenantId);
  const submittedKey = (input.apiKey ?? "").trim();
  let encryptedKey: string | null = null;
  if (submittedKey) {
    encryptedKey = encryptSecret(submittedKey);
  } else if (existing && existing.provider === provider && existing.api_key_encrypted) {
    encryptedKey = existing.api_key_encrypted;
  }
  if (!encryptedKey) {
    throw badRequest("Enter the search provider API key. It is stored encrypted and is never returned by the API.");
  }
  const engineId = (input.engineId ?? "").trim();
  if (provider === "google_cse" && !engineId) {
    throw badRequest("Google Programmable Search requires a Search Engine ID (cx).");
  }

  await run(
    `INSERT INTO search_integrations (tenant_id, provider, api_key_encrypted, engine_id, updated_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       provider = excluded.provider,
       api_key_encrypted = excluded.api_key_encrypted,
       engine_id = excluded.engine_id,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
    tenantId,
    provider,
    encryptedKey,
    engineId || null,
    userId,
    timestamp,
    timestamp,
  );
  return resolveSearchConfig(tenantId);
}
