"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isPrivateAddress = isPrivateAddress;
exports.assertPublicUrl = assertPublicUrl;
exports.fetchPublic = fetchPublic;
const promises_1 = __importDefault(require("node:dns/promises"));
const node_net_1 = __importDefault(require("node:net"));
const config_1 = require("../config");
const errors_1 = require("../lib/errors");
const BLOCKED_HOSTS = new Set([
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata",
    "instance-data",
]);
function isPrivateAddress(address) {
    if (node_net_1.default.isIPv4(address)) {
        const parts = address.split(".").map(Number);
        const [a, b] = parts;
        if (a === 0 || a === 10 || a === 127)
            return true;
        if (a === 169 && b === 254)
            return true;
        if (a === 172 && b >= 16 && b <= 31)
            return true;
        if (a === 192 && b === 168)
            return true;
        if (a === 100 && b >= 64 && b <= 127)
            return true;
        if (a === 192 && b === 0)
            return true;
        if (a === 198 && (b === 18 || b === 19))
            return true;
        if (a >= 224)
            return true;
        return false;
    }
    if (node_net_1.default.isIPv6(address)) {
        const value = address.toLowerCase().replace(/^\[|\]$/g, "");
        if (value === "::" || value === "::1")
            return true;
        if (value.startsWith("2002:") || value.startsWith("2001:0"))
            return true;
        if (value.startsWith("fc") || value.startsWith("fd"))
            return true; // unique local
        if (value.startsWith("fe80") || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb")) {
            return true;
        }
        if (value.startsWith("ff"))
            return true; // multicast
        if (value.startsWith("2001:db8"))
            return true;
        const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
        if (mapped)
            return isPrivateAddress(mapped[1]);
        return false;
    }
    return true;
}
async function assertPublicUrl(raw) {
    if (!config_1.config.enableOutboundFetch) {
        throw new errors_1.AppError(403, "forbidden", "Outbound fetching is disabled for this environment.");
    }
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw (0, errors_1.badRequest)("Enter a valid absolute URL (including https://).");
    }
    if (!["http:", "https:"].includes(url.protocol)) {
        throw (0, errors_1.badRequest)("Only http and https URLs can be inspected.");
    }
    if (url.username || url.password) {
        throw (0, errors_1.badRequest)("URLs containing credentials are not allowed.");
    }
    if (url.port && !["80", "443", "8080", "8443"].includes(url.port)) {
        throw (0, errors_1.badRequest)("That port is not permitted for remote inspection.");
    }
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!hostname || BLOCKED_HOSTS.has(hostname) || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
        throw (0, errors_1.badRequest)("That host is not eligible for remote inspection.");
    }
    if (node_net_1.default.isIP(hostname)) {
        if (isPrivateAddress(hostname))
            throw (0, errors_1.badRequest)("Private and internal addresses are blocked.");
        return url;
    }
    let records;
    try {
        records = await promises_1.default.lookup(hostname, { all: true, verbatim: true });
    }
    catch {
        throw (0, errors_1.badRequest)("The host name could not be resolved.");
    }
    if (records.length === 0)
        throw (0, errors_1.badRequest)("The host name could not be resolved.");
    if (records.some((record) => isPrivateAddress(record.address))) {
        throw (0, errors_1.badRequest)("That host resolves to a private or internal address, which is blocked.");
    }
    return url;
}
/**
 * Fetches a user-supplied public URL with SSRF guards, redirect re-validation,
 * response-size caps and a timeout. Used only for manual discovery and
 * evidence capture — never for crawling.
 */
async function fetchPublic(rawUrl, options = {}) {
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
                "User-Agent": options.userAgent ??
                    "BrandShieldEvidenceBot/0.1 (brand-protection evidence capture; +https://example.invalid/bot)",
            },
        }).catch(() => {
            throw new errors_1.AppError(502, "provider_unavailable", "The remote page could not be reached.");
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get("location");
            if (!location)
                throw new errors_1.AppError(502, "provider_unavailable", "Remote redirect without a location.");
            current = await assertPublicUrl(new URL(location, current).toString());
            continue;
        }
        const declaredLength = Number.parseInt(response.headers.get("content-length") ?? "0", 10);
        if (declaredLength > maxBytes) {
            throw new errors_1.AppError(413, "payload_too_large", "The remote response is too large to capture.");
        }
        const chunks = [];
        let total = 0;
        let truncated = false;
        if (response.body) {
            for await (const chunk of response.body) {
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
    throw new errors_1.AppError(502, "provider_unavailable", "Too many redirects while fetching the remote page.");
}
//# sourceMappingURL=safeFetch.js.map