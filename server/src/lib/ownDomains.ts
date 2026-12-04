import { config } from "../config";

/** Reduces "https://www.Example.com/path", "example.com" or "*.example.com" to "example.com". */
export function normalizeDomain(value: string | null | undefined): string {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return "";
  let host = raw;
  try {
    host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
  } catch {
    host = raw.split(/[/?#]/)[0] ?? "";
  }
  return host.replace(/^\*\./, "").replace(/^www\./, "").replace(/\.$/, "");
}

/**
 * The domains that belong to the brand owner and must never be reported as infringement: the OWN_DOMAINS
 * setting plus the brand's own website, if one is set.
 */
export function ownedDomains(brandWebsite?: string | null): string[] {
  const domains = new Set<string>(config.ownDomains);
  const fromBrand = normalizeDomain(brandWebsite);
  if (fromBrand) domains.add(fromBrand);
  return [...domains];
}

/** True when the URL's host is an owned domain or any subdomain of one (shop.example.com, www.example.com). */
export function isOwnedUrl(url: string | null | undefined, owned: string[]): boolean {
  if (!url || owned.length === 0) return false;
  const host = normalizeDomain(url);
  if (!host) return false;
  return owned.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
