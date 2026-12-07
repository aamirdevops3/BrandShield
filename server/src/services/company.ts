import type { NextFunction, Request, Response } from "express";
import { get, run, tx } from "../db";
import { config } from "../config";
import { newId, nowIso, slugify } from "../lib/crypto";
import { hashPassword } from "../lib/passwords";
import { notFound } from "../lib/errors";

/**
 * Single-company mode helpers. The database stays multi-tenant; in this mode the
 * application simply works with one "primary" tenant (the oldest) and exposes two
 * roles: admin (stored as `owner`) and user (stored as `reviewer`).
 */

export async function primaryTenantId(): Promise<string | null> {
  return (await get<{ id: string }>("SELECT id FROM tenants ORDER BY created_at ASC, id ASC LIMIT 1"))?.id ?? null;
}

/** True when no company exists yet, so the first registered user may create it. */
export async function canBootstrapCompany(): Promise<boolean> {
  return config.singleCompany && await primaryTenantId() === null;
}

/** Express guard that makes a SaaS-only route disappear in single-company mode. */
export function saasOnly(_req: Request, _res: Response, next: NextFunction): void {
  if (config.singleCompany) return next(notFound("Not found."));
  next();
}

/**
 * Collapse legacy roles to the two single-company roles:
 *   owner / manager / legal_approver -> owner (Admin)
 *   reviewer / viewer               -> reviewer (User)
 * Idempotent; runs at startup in single-company mode only.
 */
export async function normalizeRolesForSingleCompany(): Promise<void> {
  if (!config.singleCompany) return;
  await tx(async () => {
    await run("UPDATE memberships SET role = 'owner' WHERE role IN ('manager','legal_approver')");
    await run("UPDATE memberships SET role = 'reviewer' WHERE role = 'viewer'");
    await run("UPDATE invitations SET role = 'owner' WHERE role IN ('manager','legal_approver') AND accepted_at IS NULL");
    await run("UPDATE invitations SET role = 'reviewer' WHERE role = 'viewer' AND accepted_at IS NULL");
  });
}

/** Create the company workspace and make `userId` its first Admin. */
export async function createCompanyWithAdmin(userId: string): Promise<string> {
  const tenantId = newId("ten");
  const timestamp = nowIso();
  const periodEnd = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  await tx(async () => {
    await run(
      `INSERT INTO tenants (id, name, slug, plan_id, status, trial_ends_at, data_region, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, 'enterprise', 'active', NULL, 'eu-west', ?, ?, ?)`,
      tenantId,
      config.companyName,
      slugify(config.companyName) || "company",
      JSON.stringify({ notifyHighPriority: true, notifyWeeklyDigest: true }),
      timestamp,
      timestamp,
    );
    await run(
      "INSERT INTO memberships (id, tenant_id, user_id, role, status, created_at) VALUES (?, ?, ?, 'owner', 'active', ?)",
      newId("mem"),
      tenantId,
      userId,
      timestamp,
    );
    await run(
      `INSERT INTO subscriptions (id, tenant_id, plan_id, status, provider, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, 'enterprise', 'active', 'sandbox', ?, ?, ?, ?)`,
      newId("sub"),
      tenantId,
      timestamp,
      periodEnd,
      timestamp,
      timestamp,
    );
  });
  return tenantId;
}

/**
 * First start of an empty single-company install: create the company, its default
 * brand and the default administrator (username/password from config, "Admin"/"Admin").
 * Does nothing when a company already exists.
 */
export async function bootstrapDefaultCompany(): Promise<boolean> {
  if (!await canBootstrapCompany()) return false;
  const timestamp = nowIso();
  const userId = newId("usr");
  const username = config.adminUsername.toLowerCase();
  await run(
    `INSERT INTO users (id, email, password_hash, display_name, status, email_verified_at, is_platform_admin,
       mfa_enabled, notification_prefs_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, 0, 0, '{"emailNotifications":true}', ?, ?)`,
    userId,
    username,
    hashPassword(config.adminPassword),
    config.adminUsername,
    timestamp,
    timestamp,
    timestamp,
  );
  const tenantId = await createCompanyWithAdmin(userId);
  const brandName = config.companyName;
  await run(
    `INSERT INTO brands (id, tenant_id, brand_name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    newId("brd"),
    tenantId,
    brandName,
    slugify(brandName) || "brand",
    timestamp,
    timestamp,
  );
  return true;
}
