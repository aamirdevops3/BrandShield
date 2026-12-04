import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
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

export function saveBuffer(key: string, data: Buffer): void {
  const target = absolutePath(key);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data, { mode: 0o600 });
}

export function saveFile(key: string, sourcePath: string): void {
  const target = absolutePath(key);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(sourcePath, target);
  fs.chmodSync(target, 0o600);
}

export function readFile(key: string): Buffer {
  try {
    return fs.readFileSync(absolutePath(key));
  } catch {
    throw notFound("File not found.");
  }
}

export function fileExists(key: string): boolean {
  try {
    return fs.statSync(absolutePath(key)).isFile();
  } catch {
    return false;
  }
}

export function fileSize(key: string): number {
  try {
    return fs.statSync(absolutePath(key)).size;
  } catch {
    return 0;
  }
}

export function removeFile(key: string): void {
  try {
    fs.unlinkSync(absolutePath(key));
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

export function tenantStorageBytes(tenantId: string): number {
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
