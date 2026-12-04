import { all, get, run } from "../db";
import { addDays, addMinutes, hmac, newId, nowIso, randomToken, safeEqual, sha256 } from "../lib/crypto";
import { config } from "../config";
import { AppError, unauthorized } from "../lib/errors";
import type { AuthUser } from "../types";

export interface SessionUserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  status: string;
  email_verified_at: string | null;
  is_platform_admin: number;
  mfa_enabled: number;
  mfa_secret: string | null;
  notification_prefs_json: string;
  created_at: string;
  updated_at: string;
}

export function publicUser(row: SessionUserRow | Record<string, unknown>): AuthUser {
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    isPlatformAdmin: Number(row.is_platform_admin) === 1,
    emailVerifiedAt: (row.email_verified_at as string | null) ?? null,
    mfaEnabled: Number(row.mfa_enabled) === 1,
    status: String(row.status),
  };
}

export function findUserByEmail(email: string): SessionUserRow | undefined {
  return get<SessionUserRow>("SELECT * FROM users WHERE email = ?", email.trim());
}

export function findUserById(id: string): SessionUserRow | undefined {
  return get<SessionUserRow>("SELECT * FROM users WHERE id = ?", id);
}

export function createUser(input: {
  email: string;
  passwordHash: string;
  displayName: string;
  isPlatformAdmin?: boolean;
}): SessionUserRow {
  const id = newId("usr");
  const timestamp = nowIso();
  run(
    `INSERT INTO users (id, email, password_hash, display_name, status, is_platform_admin, notification_prefs_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    id,
    input.email.trim(),
    input.passwordHash,
    input.displayName.trim(),
    input.isPlatformAdmin ? 1 : 0,
    JSON.stringify({ emailNotifications: true }),
    timestamp,
    timestamp,
  );
  return findUserById(id) as SessionUserRow;
}

export function createSession(userId: string, meta: { userAgent?: string; ip?: string }): { token: string; expiresAt: string } {
  const token = randomToken(32);
  const expiresAt = addDays(new Date(), config.sessionTtlDays).toISOString();
  run(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, ip, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    newId("ses"),
    userId,
    sha256(token),
    meta.userAgent?.slice(0, 300) ?? null,
    meta.ip ?? null,
    expiresAt,
    nowIso(),
  );
  return { token, expiresAt };
}

export function resolveSession(token: string | undefined): SessionUserRow | null {
  if (!token) return null;
  const row = get<SessionUserRow & { expires_at: string }>(
    `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    sha256(token),
  );
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    run("DELETE FROM sessions WHERE token_hash = ?", sha256(token));
    return null;
  }
  if (row.status !== "active") return null;
  return row;
}

export function destroySession(token: string | undefined): void {
  if (!token) return;
  run("DELETE FROM sessions WHERE token_hash = ?", sha256(token));
}

export function destroyAllSessions(userId: string): void {
  run("DELETE FROM sessions WHERE user_id = ?", userId);
  run(
    "UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, updated_at = ? WHERE id = ?",
    nowIso(),
    userId,
  );
}

export function createEmailToken(userId: string, kind: "verify_email" | "reset_password"): string {
  const token = randomToken(24);
  run(
    `INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    newId("tok"),
    userId,
    kind,
    sha256(token),
    addMinutes(new Date(), kind === "verify_email" ? 60 * 24 : 60).toISOString(),
    nowIso(),
  );
  return token;
}

export function consumeEmailToken(
  token: string,
  kind: "verify_email" | "reset_password",
): { userId: string } {
  const row = get<{ id: string; user_id: string; expires_at: string; used_at: string | null }>(
    "SELECT * FROM email_tokens WHERE token_hash = ? AND kind = ?",
    sha256(token),
    kind,
  );
  if (!row || row.used_at || new Date(row.expires_at) < new Date()) {
    throw new AppError(400, "bad_request", "This link is invalid or has expired. Request a new one.");
  }
  run("UPDATE email_tokens SET used_at = ? WHERE id = ?", nowIso(), row.id);
  return { userId: row.user_id };
}

export function listMembershipsForUser(userId: string): Record<string, unknown>[] {
  return all(
    `SELECT t.id AS tenant_id, t.name, t.slug, t.plan_id, t.status, t.trial_ends_at, m.role
     FROM memberships m JOIN tenants t ON t.id = m.tenant_id
     WHERE m.user_id = ? AND m.status = 'active' AND t.status != 'suspended'
       ${config.singleCompany ? "AND t.id = (SELECT id FROM tenants ORDER BY created_at ASC, id ASC LIMIT 1)" : ""}
     ORDER BY t.name`,
    userId,
  );
}

export function sessionCookieOptions(): {
  httpOnly: boolean;
  sameSite: "lax" | "strict" | "none";
  secure: boolean;
  maxAge: number;
  path: string;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: config.isProd,
    maxAge: config.sessionTtlDays * 24 * 60 * 60 * 1000,
    path: "/",
  };
}

/* ------------------------------- MFA challenge ---------------------------- */

export function issueMfaChallenge(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, exp: Math.floor(Date.now() / 1000) + 10 * 60 }),
  ).toString("base64url");
  return `${payload}.${hmac(payload, config.sessionSecret)}`;
}

export function verifyMfaChallenge(challenge: string): string {
  const [payload, signature] = (challenge ?? "").split(".");
  if (!payload || !signature || !safeEqual(signature, hmac(payload, config.sessionSecret))) {
    throw unauthorized("The verification challenge is invalid. Sign in again.");
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      userId: string;
      exp: number;
    };
    if (!parsed.userId || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      throw unauthorized("The verification challenge has expired. Sign in again.");
    }
    return parsed.userId;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw unauthorized("The verification challenge is invalid. Sign in again.");
  }
}
