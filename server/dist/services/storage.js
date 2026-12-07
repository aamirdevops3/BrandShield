"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.storageRoot = storageRoot;
exports.assertSafeKey = assertSafeKey;
exports.absolutePath = absolutePath;
exports.saveBuffer = saveBuffer;
exports.saveFile = saveFile;
exports.readFile = readFile;
exports.openFileStream = openFileStream;
exports.fileExists = fileExists;
exports.fileSize = fileSize;
exports.removeFile = removeFile;
exports.tenantKeyPrefix = tenantKeyPrefix;
exports.keyBelongsToTenant = keyBelongsToTenant;
exports.tenantStorageBytes = tenantStorageBytes;
exports.signDownload = signDownload;
exports.verifyDownload = verifyDownload;
exports.contentTypeForKey = contentTypeForKey;
const node_fs_1 = __importDefault(require("node:fs"));
const node_stream_1 = require("node:stream");
const blob_1 = require("@vercel/blob");
const node_path_1 = __importDefault(require("node:path"));
const config_1 = require("../config");
const db_1 = require("../db");
const errors_1 = require("../lib/errors");
const crypto_1 = require("../lib/crypto");
const KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$/;
function storageRoot() {
    node_fs_1.default.mkdirSync(config_1.config.storageDir, { recursive: true });
    return config_1.config.storageDir;
}
function assertSafeKey(key) {
    if (!KEY_PATTERN.test(key) || key.includes("..") || key.includes("//")) {
        throw (0, errors_1.badRequest)("Invalid storage key.");
    }
    return key;
}
function absolutePath(key) {
    assertSafeKey(key);
    return node_path_1.default.join(storageRoot(), key);
}
/* Objects live in Vercel Blob (private store) when BLOB_READ_WRITE_TOKEN is set, otherwise on local disk. */
function useBlob() {
    return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}
async function saveBuffer(key, data) {
    assertSafeKey(key);
    if (useBlob()) {
        await (0, blob_1.put)(key, data, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: contentTypeForKey(key) });
        return;
    }
    const target = absolutePath(key);
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(target), { recursive: true });
    node_fs_1.default.writeFileSync(target, data, { mode: 0o600 });
}
async function saveFile(key, sourcePath) {
    await saveBuffer(key, node_fs_1.default.readFileSync(sourcePath));
}
async function readFile(key) {
    assertSafeKey(key);
    try {
        if (useBlob()) {
            const result = await (0, blob_1.get)(key, { access: "private" });
            if (!result || result.statusCode !== 200)
                throw new Error("missing");
            return Buffer.from(await new Response(result.stream).arrayBuffer());
        }
        return node_fs_1.default.readFileSync(absolutePath(key));
    }
    catch {
        throw (0, errors_1.notFound)("File not found.");
    }
}
/** Streams an object to a response. Returns false when the object does not exist. */
async function openFileStream(key) {
    assertSafeKey(key);
    if (useBlob()) {
        try {
            const result = await (0, blob_1.get)(key, { access: "private" });
            if (!result || result.statusCode !== 200)
                return null;
            return node_stream_1.Readable.fromWeb(result.stream);
        }
        catch {
            return null;
        }
    }
    const target = absolutePath(key);
    return node_fs_1.default.existsSync(target) ? node_fs_1.default.createReadStream(target) : null;
}
async function fileExists(key) {
    assertSafeKey(key);
    if (useBlob()) {
        try {
            await (0, blob_1.head)(key);
            return true;
        }
        catch {
            return false;
        }
    }
    try {
        return node_fs_1.default.statSync(absolutePath(key)).isFile();
    }
    catch {
        return false;
    }
}
async function fileSize(key) {
    assertSafeKey(key);
    if (useBlob()) {
        try {
            return (await (0, blob_1.head)(key)).size;
        }
        catch {
            return 0;
        }
    }
    try {
        return node_fs_1.default.statSync(absolutePath(key)).size;
    }
    catch {
        return 0;
    }
}
async function removeFile(key) {
    assertSafeKey(key);
    try {
        if (useBlob())
            await (0, blob_1.del)(key);
        else
            node_fs_1.default.unlinkSync(absolutePath(key));
    }
    catch {
        /* best effort */
    }
}
function tenantKeyPrefix(tenantId) {
    return `tenants/${tenantId}/`;
}
function keyBelongsToTenant(key, tenantId) {
    return key.startsWith(tenantKeyPrefix(tenantId));
}
async function tenantStorageBytes(tenantId) {
    if (useBlob()) {
        // Object listing is a network call per request, so the quota is estimated from the sizes recorded in the database
        // (asset versions + documents). Thumbnails and evidence snapshots are not counted in Blob mode.
        const versions = (await (0, db_1.get)("SELECT COALESCE(SUM(size_bytes),0) AS total FROM asset_versions WHERE tenant_id = ?", tenantId))?.total ?? 0;
        const documents = (await (0, db_1.get)("SELECT COALESCE(SUM(size_bytes),0) AS total FROM documents WHERE tenant_id = ?", tenantId))?.total ?? 0;
        return versions + documents;
    }
    const root = absolutePath(`tenants/${tenantId}`);
    let total = 0;
    const walk = (directory) => {
        let entries;
        try {
            entries = node_fs_1.default.readdirSync(directory, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            const full = node_path_1.default.join(directory, entry.name);
            if (entry.isDirectory())
                walk(full);
            else if (entry.isFile()) {
                try {
                    total += node_fs_1.default.statSync(full).size;
                }
                catch {
                    /* ignore vanished files */
                }
            }
        }
    };
    walk(root);
    return total;
}
function signDownload(key, tenantId, userId, ttlSeconds = 600, filename) {
    const payload = {
        key,
        tenantId,
        userId,
        exp: Math.floor(Date.now() / 1000) + ttlSeconds,
        ...(filename ? { filename } : {}),
    };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = (0, crypto_1.hmac)(body, config_1.config.sessionSecret);
    return `${body}.${signature}`;
}
function verifyDownload(token) {
    const [body, signature] = token.split(".");
    if (!body || !signature)
        throw new errors_1.AppError(401, "unauthorized", "Invalid download token.");
    if (!(0, crypto_1.safeEqual)(signature, (0, crypto_1.hmac)(body, config_1.config.sessionSecret))) {
        throw new errors_1.AppError(401, "unauthorized", "Invalid download token.");
    }
    let payload;
    try {
        payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    }
    catch {
        throw new errors_1.AppError(401, "unauthorized", "Invalid download token.");
    }
    if (!payload.key || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
        throw new errors_1.AppError(401, "unauthorized", "This download link has expired.");
    }
    assertSafeKey(payload.key);
    return payload;
}
function contentTypeForKey(key) {
    const ext = node_path_1.default.extname(key).toLowerCase();
    const map = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".pdf": "application/pdf",
        ".zip": "application/zip",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json",
        ".txt": "text/plain; charset=utf-8",
    };
    return map[ext] ?? "application/octet-stream";
}
//# sourceMappingURL=storage.js.map