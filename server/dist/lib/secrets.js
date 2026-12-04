"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.encryptSecret = encryptSecret;
exports.decryptSecret = decryptSecret;
const node_crypto_1 = __importDefault(require("node:crypto"));
const config_1 = require("../config");
const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
function encryptionKey() {
    // A dedicated derivation from the application secret, so the same secret can
    // be used for session signing without reusing the raw key bytes.
    return node_crypto_1.default.createHash("sha256").update(`brandshield:search-integration:${config_1.config.sessionSecret}`).digest();
}
function encryptSecret(plaintext) {
    const iv = node_crypto_1.default.randomBytes(12);
    const cipher = node_crypto_1.default.createCipheriv(ALGORITHM, encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}
function decryptSecret(payload) {
    if (!payload)
        return null;
    const [version, ivRaw, tagRaw, ciphertextRaw] = payload.split(".");
    if (version !== VERSION || !ivRaw || !tagRaw || !ciphertextRaw)
        return null;
    try {
        const decipher = node_crypto_1.default.createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(ivRaw, "base64url"));
        decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
        return Buffer.concat([decipher.update(Buffer.from(ciphertextRaw, "base64url")), decipher.final()]).toString("utf8");
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=secrets.js.map