"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSearchEngine = isSearchEngine;
exports.isGoogleRedirect = isGoogleRedirect;
exports.plainRedirectTarget = plainRedirectTarget;
/**
 * Search engines are where results are *found*, never where infringing goods are *sold*. Google Lens frequently
 * returns "google.com/goto?url=..." redirect wrappers instead of the store's own address; those must be unwrapped
 * to the real store URL, and anything that is still a search-engine page is not a takedown target.
 */
const SEARCH_ENGINE = /(^|\.)(google|bing|yahoo|duckduckgo|yandex|baidu|ecosia|brave)\.[a-z]{2,3}(\.[a-z]{2})?$/i;
const GOOGLE_REDIRECT_PATHS = /^\/(goto|url|imgres|aclk)(\/|$)/;
function hostOf(value) {
    try {
        return new URL(value.includes("://") ? value : `https://${value}`).hostname.toLowerCase().replace(/\.$/, "");
    }
    catch {
        return "";
    }
}
/** True when the URL or host belongs to a search engine (Google, Bing, ...). */
function isSearchEngine(urlOrHost) {
    if (!urlOrHost)
        return false;
    const host = hostOf(urlOrHost);
    return Boolean(host) && SEARCH_ENGINE.test(host);
}
/** True when the URL is a Google redirect wrapper whose real destination is hidden inside it. */
function isGoogleRedirect(url) {
    try {
        const parsed = new URL(url);
        return SEARCH_ENGINE.test(parsed.hostname) && GOOGLE_REDIRECT_PATHS.test(parsed.pathname);
    }
    catch {
        return false;
    }
}
/** Destination given in plain query parameters (google.com/url?q=https://store.example/...), if any. */
function plainRedirectTarget(url) {
    try {
        const parsed = new URL(url);
        for (const name of ["url", "q"]) {
            const value = parsed.searchParams.get(name);
            if (value && /^https?:\/\//i.test(value))
                return value;
        }
    }
    catch {
        // not a URL
    }
    return null;
}
//# sourceMappingURL=searchEngines.js.map