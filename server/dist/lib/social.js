"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSocialMedia = isSocialMedia;
/**
 * Social media platforms. A detection on one of these always goes to Detection Review for a person to look at,
 * even at a very high similarity score, because the right action there (report to the platform, contact the
 * account holder) is a judgement call and the page may be the brand's own channel or an authorised reseller.
 */
const SOCIAL_DOMAINS = [
    "instagram.com",
    "facebook.com",
    "fb.com",
    "fb.me",
    "fb.watch",
    "tiktok.com",
    "twitter.com",
    "x.com",
    "t.co",
    "youtube.com",
    "youtu.be",
    "reddit.com",
    "snapchat.com",
    "threads.net",
    "linkedin.com",
    "tumblr.com",
    "vk.com",
    "weibo.com",
    "wechat.com",
    "telegram.org",
    "t.me",
    "whatsapp.com",
    "discord.com",
    "discord.gg",
    "bsky.app",
    "mastodon.social",
    "lemon8-app.com",
    "xiaohongshu.com",
    "linktr.ee",
];
function hostOf(value) {
    const raw = value.trim().toLowerCase();
    if (!raw)
        return "";
    try {
        return new URL(raw.includes("://") ? raw : `https://${raw}`).hostname.replace(/\.$/, "");
    }
    catch {
        return raw.split(/[/?#]/)[0] ?? "";
    }
}
/** True when the URL or host is a social media platform (or a subdomain of one, e.g. m.facebook.com). */
function isSocialMedia(urlOrHost) {
    if (!urlOrHost)
        return false;
    const host = hostOf(urlOrHost);
    if (!host)
        return false;
    // Pinterest runs on many country domains (pinterest.com, pinterest.co.uk, pinterest.fr, ...).
    if (/(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host))
        return true;
    return SOCIAL_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
//# sourceMappingURL=social.js.map