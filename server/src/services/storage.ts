import fs from "node:fs";
import { Readable } from "node:stream";
import { put as blobPut, get as blobGet, head as blobHead, del as blobDel } from "@vercel/blob";
import path from "node:path";
import { config } from "../config";
import { get, run } from "../db";
import { AppError, badRequest, notFound } from "../lib/errors";
import { hmac, safeEqual } from "../lib/crypto";

const KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$/;

export function storageRoot(): string {
  fs.mkdirSync(config.storageDir, { recursive: true });
  return config.storageDir;
}

export function assertSafeKey(key: string): string {
  if (!KEY_PATTERN.test(key) || key.includes("..") || key.includes("//")) {
    throw badRequest("Invalid storage key.");
  }
  return key;
}

export function absolutePath(key: string): string {
  assertSafeKey(key);
  return path.join(storageRoot(), key);
}

/*
 * Where objects live:
 *   STORAGE_BACKEND=postgres  -> the `stored_files` table (free-tier friendly; used on Vercel without Blob)
 *   BLOB_READ_WRITE_TOKEN set -> private Vercel Blob store
 *   otherwise                 -> local disk under STORAGE_DIR
 */
type Backend = "postgres" | "blob" | "disk";

function backend(): Backend {
  if ((process.env.STORAGE_BACKEND ?? "").toLowerCase() === "postgres") return "postgres";
  return process.env.BLOB_READ_WRITE_TOKEN ? "blob" : "disk";
}

/** Original asset images are not kept in the database store; fall back to the thumbnail saved next to them. */
function thumbnailFallback(key: string): string | null {
  const match = key.match(/^(.*\/assets\/[^/]+\/)(v\d+)\.[a-z0-9]+$/i);
  return match ? `${match[1]}thumb-${match[2]}.webp` : null;
}

interface StoredRow {
  content: Buffer;
  size_bytes: number;
}

async function readStored(key: string): Promise<StoredRow | undefined> {
  const row = await get<StoredRow>("SELECT content, size_bytes FROM stored_files WHERE key = ?", key);
  if (row) return row;
  const fallback = thumbnailFallback(key);
  return fallback ? get<StoredRow>("SELECT content, size_bytes FROM stored_files WHERE key = ?", fallback) : undefined;
}

export async function saveBuffer(key: string, data: Buffer): Promise<void> {
  assertSafeKey(key);
  const mode = backend();
  if (mode === "postgres") {
    await run(
      `INSERT INTO stored_files (key, content, content_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, content_type = EXCLUDED.content_type,
         size_bytes = EXCLUDED.size_bytes, created_at = EXCLUDED.created_at`,
      key,
      data,
      contentTypeForKey(key),
      data.length,
      new Date().toISOString(),
    );
    return;
  }
  if (mode === "blob") {
    await blobPut(key, data, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: contentTypeForKey(key) });
    return;
  }
  const target = absolutePath(key);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data, { mode: 0o600 });
}

export async function saveFile(key: string, sourcePath: string): Promise<void> {
  await saveBuffer(key, fs.readFileSync(sourcePath));
}

export async function readFile(key: string): Promise<Buffer> {
  assertSafeKey(key);
  try {
    const mode = backend();
    if (mode === "postgres") {
      const row = await readStored(key);
      if (!row) throw new Error("missing");
      return Buffer.from(row.content);
    }
    if (mode === "blob") {
      const result = await blobGet(key, { access: "private" });
      if (!result || result.statusCode !== 200) throw new Error("missing");
      return Buffer.from(await new Response(result.stream).arrayBuffer());
    }
    return fs.readFileSync(absolutePath(key));
  } catch {
    throw notFound("File not found.");
  }
}

/** Streams an object to a response. Returns null when the object does not exist. */
export async function openFileStream(key: string): Promise<Readable | null> {
  assertSafeKey(key);
  const mode = backend();
  if (mode === "postgres") {
    const row = await readStored(key);
    return row ? Readable.from([Buffer.from(row.content)]) : null;
  }
  if (mode === "blob") {
    try {
      const result = await blobGet(key, { access: "private" });
      if (!result || result.statusCode !== 200) return null;
      return Readable.fromWeb(result.stream as unknown as import("node:stream/web").ReadableStream);
    } catch {
      return null;
    }
  }
  const target = absolutePath(key);
  return fs.existsSync(target) ? fs.createReadStream(target) : null;
}

export async function fileExists(key: string): Promise<boolean> {
  assertSafeKey(key);
  const mode = backend();
  if (mode === "postgres") return Boolean(await get("SELECT 1 AS ok FROM stored_files WHERE key = ?", key));
  if (mode === "blob") {
    try {
      await blobHead(key);
      return true;
    } catch {
      return false;
    }
  }
  try {
    return fs.statSync(absolutePath(key)).isFile();
  } catch {
    return false;
  }
}

export async function fileSize(key: string): Promise<number> {
  assertSafeKey(key);
  const mode = backend();
  if (mode === "postgres") return (await get<{ size_bytes: number }>("SELECT size_bytes FROM stored_files WHERE key = ?", key))?.size_bytes ?? 0;
  if (mode === "blob") {
    try {
      return (await blobHead(key)).size;
    } catch {
      return 0;
    }
  }
  try {
    return fs.statSync(absolutePath(key)).size;
  } catch {
    return 0;
  }
}

export async function removeFile(key: string): Promise<void> {
  assertSafeKey(key);
  try {
    const mode = backend();
    if (mode === "postgres") await run("DELETE FROM stored_files WHERE key = ?", key);
    else if (mode === "blob") await blobDel(key);
    else fs.unlinkSync(absolutePath(key));
  } catch {
    /* best effort */
  }
}

export function tenantKeyPrefix(tenantId: string): string {
  return `tenants/${tenantId}/`;
}

export function keyBelongsToTenant(key: string, tenantId: string): boolean {
  return key.startsWith(tenantKeyPrefix(tenantId));
}

export async function tenantStorageBytes(tenantId: string): Promise<number> {
  if (backend() !== "disk") {
    // Listing remote storage per request is slow, so the quota is estimated from the sizes recorded in the database
    // (asset versions + documents). Thumbnails and evidence snapshots are not counted.
    const versions = (await get<{ total: number }>("SELECT COALESCE(SUM(size_bytes),0) AS total FROM asset_versions WHERE tenant_id = ?", tenantId))?.total ?? 0;
    const documents = (await get<{ total: number }>("SELECT COALESCE(SUM(size_bytes),0) AS total FROM documents WHERE tenant_id = ?", tenantId))?.total ?? 0;
    return versions + documents;
  }
  const root = absolutePath(`tenants/${tenantId}`);
  let total = 0;
  const walk = (directory: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          /* ignore vanished files */
        }
      }
    }
  };
  walk(root);
  return total;
}

/* ------------------------------ signed URLs ------------------------------ */

interface DownloadPayload {
  key: string;
  tenantId: string;
  userId: string;
  exp: number;
  filename?: string;
}

export function signDownload(
  key: string,
  tenantId: string,
  userId: string,
  ttlSeconds = 600,
  filename?: string,
): string {
  const payload: DownloadPayload = {
    key,
    tenantId,
    userId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    ...(filename ? { filename } : {}),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = hmac(body, config.sessionSecret);
  return `${body}.${signature}`;
}

export function verifyDownload(token: string): DownloadPayload {
  const [body, signature] = token.split(".");
  if (!body || !signature) throw new AppError(401, "unauthorized", "Invalid download token.");
  if (!safeEqual(signature, hmac(body, config.sessionSecret))) {
    throw new AppError(401, "unauthorized", "Invalid download token.");
  }
  let payload: DownloadPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as DownloadPayload;
  } catch {
    throw new AppError(401, "unauthorized", "Invalid download token.");
  }
  if (!payload.key || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
    throw new AppError(401, "unauthorized", "This download link has expired.");
  }
  assertSafeKey(payload.key);
  return payload;
}

export function contentTypeForKey(key: string): string {
  const ext = path.extname(key).toLowerCase();
  const map: Record<string, string> = {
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
