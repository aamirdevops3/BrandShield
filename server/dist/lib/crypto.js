"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.randomToken = randomToken;
exports.newId = newId;
exports.sha256 = sha256;
exports.hmac = hmac;
exports.safeEqual = safeEqual;
exports.nowIso = nowIso;
exports.addDays = addDays;
exports.addMinutes = addMinutes;
exports.slugify = slugify;
exports.escapeHtml = escapeHtml;
exports.expiresIn = expiresIn;
const node_crypto_1 = __importDefault(require("node:crypto"));
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
function randomToken(bytes = 32) {
    return node_crypto_1.default.randomBytes(bytes).toString("base64url");
}
function newId(prefix) {
    // 10 random characters + timestamp component for sortability/debuggability.
    const time = Date.now().toString(36).slice(-6);
    const random = Array.from(node_crypto_1.default.randomBytes(10))
        .map((b) => ALPHABET[b % ALPHABET.length])
        .join("");
    return `${prefix}_${time}${random}`;
}
function sha256(value) {
    return node_crypto_1.default.createHash("sha256").update(value).digest("hex");
}
function hmac(value, secret) {
    return node_crypto_1.default.createHmac("sha256", secret).update(value).digest("base64url");
}
function safeEqual(a, b) {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ab.length !== bb.length)
        return false;
    return node_crypto_1.default.timingSafeEqual(ab, bb);
}
function nowIso() {
    return new Date().toISOString();
}
function addDays(date, days) {
    const copy = new Date(date);
    copy.setUTCDate(copy.getUTCDate() + days);
    return copy;
}
function addMinutes(date, minutes) {
    return new Date(date.getTime() + minutes * 60_000);
}
function slugify(value) {
    return value
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60);
}
function escapeHtml(value) {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
function expiresIn(seconds) {
    return new Date(Date.now() + seconds * 1000).toISOString();
}
//# sourceMappingURL=crypto.js.map