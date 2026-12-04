"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.hashPassword = hashPassword;
exports.verifyPassword = verifyPassword;
exports.passwordProblems = passwordProblems;
exports.generateTotpSecret = generateTotpSecret;
exports.totpCode = totpCode;
exports.verifyTotp = verifyTotp;
exports.totpUri = totpUri;
const node_crypto_1 = __importDefault(require("node:crypto"));
const SCRYPT_N = 16384;
const KEYLEN = 64;
const PREFIX = "scrypt";
function hashPassword(password) {
    const salt = node_crypto_1.default.randomBytes(16);
    const derived = node_crypto_1.default.scryptSync(password.normalize("NFKC"), salt, KEYLEN, { N: SCRYPT_N });
    return `${PREFIX}$${SCRYPT_N}$${salt.toString("hex")}$${derived.toString("hex")}`;
}
function verifyPassword(password, stored) {
    try {
        const [prefix, nRaw, saltHex, hashHex] = stored.split("$");
        if (prefix !== PREFIX)
            return false;
        const n = Number.parseInt(nRaw, 10);
        if (!Number.isFinite(n) || n < 1024)
            return false;
        const salt = Buffer.from(saltHex, "hex");
        const expected = Buffer.from(hashHex, "hex");
        const actual = node_crypto_1.default.scryptSync(password.normalize("NFKC"), salt, expected.length, { N: n });
        return expected.length === actual.length && node_crypto_1.default.timingSafeEqual(expected, actual);
    }
    catch {
        return false;
    }
}
function passwordProblems(password) {
    const problems = [];
    if (password.length < 12)
        problems.push("Use at least 12 characters.");
    if (!/[a-z]/.test(password))
        problems.push("Include a lowercase letter.");
    if (!/[A-Z]/.test(password))
        problems.push("Include an uppercase letter.");
    if (!/[0-9]/.test(password))
        problems.push("Include a number.");
    if (/^(password|letmein|qwerty|12345)/i.test(password))
        problems.push("Avoid common passwords.");
    return problems;
}
/* ------------------------------- TOTP (MFA) ------------------------------- */
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function generateTotpSecret() {
    const bytes = node_crypto_1.default.randomBytes(20);
    let bits = "";
    for (const byte of bytes)
        bits += byte.toString(2).padStart(8, "0");
    let out = "";
    for (let i = 0; i + 5 <= bits.length; i += 5) {
        out += BASE32[Number.parseInt(bits.slice(i, i + 5), 2)];
    }
    return out;
}
function base32Decode(input) {
    const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
    let bits = "";
    for (const char of clean) {
        const index = BASE32.indexOf(char);
        if (index === -1)
            continue;
        bits += index.toString(2).padStart(5, "0");
    }
    const bytes = [];
    for (let i = 0; i + 8 <= bits.length; i += 8)
        bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
    return Buffer.from(bytes);
}
function totpCode(secret, counter) {
    const key = base32Decode(secret);
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64BE(BigInt(counter));
    const digest = node_crypto_1.default.createHmac("sha1", key).update(buffer).digest();
    const offset = digest[digest.length - 1] & 0x0f;
    const binary = ((digest[offset] & 0x7f) << 24) |
        ((digest[offset + 1] & 0xff) << 16) |
        ((digest[offset + 2] & 0xff) << 8) |
        (digest[offset + 3] & 0xff);
    return String(binary % 1_000_000).padStart(6, "0");
}
function verifyTotp(secret, code, window = 1) {
    const normalized = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(normalized))
        return false;
    const step = Math.floor(Date.now() / 30_000);
    for (let offset = -window; offset <= window; offset += 1) {
        const expected = totpCode(secret, step + offset);
        if (node_crypto_1.default.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized)))
            return true;
    }
    return false;
}
function totpUri(secret, email) {
    const issuer = encodeURIComponent("BrandShield");
    const account = encodeURIComponent(email);
    return `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}
//# sourceMappingURL=passwords.js.map