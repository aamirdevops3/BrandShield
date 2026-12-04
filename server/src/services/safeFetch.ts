import dns from "node:dns/promises";
import net from "node:net";
import { config } from "../config";
import { AppError, badRequest } from "../lib/errors";

export interface FetchedResource {
  status: number;
  finalUrl: string;
  contentType: string;
  buffer: Buffer;
  truncated: boolean;
}

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

export function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const parts = address.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(address)) {
    const value = address.toLowerCase().replace(/^\[|\]$/g, "");
    if (value === "::" || value === "::1") return true;
    if (value.startsWith("2002:") || value.startsWith("2001:0")) return true;
    if (value.startsWith("fc") || value.startsWith("fd")) return true; // unique local
    if (value.startsWith("fe80") || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb")) {
      return true;
    }
    if (value.startsWith("ff")) return true; // multicast
    if (value.startsWith("2001:db8")) return true;
    const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return false;
  }
  return true;
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  if (!config.enableOutboundFetch) {
    throw new AppError(403, "forbidden", "Outbound fetching is disabled for this environment.");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest("Enter a valid absolute URL (including https://).");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw badRequest("Only http and https URLs can be inspected.");
  }
  if (url.username || url.password) {
    throw badRequest("URLs containing credentials are not allowed.");
  }
  if (url.port && !["80", "443", "8080", "8443"].includes(url.port)) {
    throw badRequest("That port is not permitted for remote inspection.");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname || BLOCKED_HOSTS.has(hostname) || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw badRequest("That host is not eligible for remote inspection.");
  }
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw badRequest("Private and internal addresses are blocked.");
    return url;
  }
  let records: { address: string; family: number }[];
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw badRequest("The host name could not be resolved.");
  }
  if (records.length === 0) throw badRequest("The host name could not be resolved.");
  if (records.some((record) => isPrivateAddress(record.address))) {
    throw badRequest("That host resolves to a private or internal address, which is blocked.");
  }
  return url;
}

interface FetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  accept?: string;
  userAgent?: string;
}

/**
 * Fetches a user-supplied public URL with SSRF guards, redirect re-validation,
 * response-size caps and a timeout. Used only for manual discovery and
 * evidence capture — never for crawling.
 */
export async function fetchPublic(
  rawUrl: string,
  options: FetchOptions = {},
): Promise<FetchedResource> {
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const accept = options.accept ?? "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.1";
  let current = await assertPublicUrl(rawUrl);

  for (let hop = 0; hop < 4; hop += 1) {
    const response = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: accept,
        "User-Agent":
          options.userAgent ??
          "BrandShieldEvidenceBot/0.1 (brand-protection evidence capture; +https://example.invalid/bot)",
      },
    }).catch(() => {
      throw new AppError(502, "provider_unavailable", "The remote page could not be reached.");
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new AppError(502, "provider_unavailable", "Remote redirect without a location.");
      current = await assertPublicUrl(new URL(location, current).toString());
      continue;
    }

    const declaredLength = Number.parseInt(response.headers.get("content-length") ?? "0", 10);
    if (declaredLength > maxBytes) {
      throw new AppError(413, "payload_too_large", "The remote response is too large to capture.");
    }
    const chunks: Buffer[] = [];
    let total = 0;
    let truncated = false;
    if (response.body) {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          chunks.push(Buffer.from(chunk).subarray(0, Math.max(0, maxBytes - (total - chunk.byteLength))));
          truncated = true;
          break;
        }
        chunks.push(Buffer.from(chunk));
      }
    }
    return {
      status: response.status,
      finalUrl: current.toString(),
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      buffer: Buffer.concat(chunks),
      truncated,
    };
  }
  throw new AppError(502, "provider_unavailable", "Too many redirects while fetching the remote page.");
}
