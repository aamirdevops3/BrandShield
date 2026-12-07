import type { NextFunction, Request, Response } from "express";
import { get } from "../db";
import { COOKIE_NAME, TENANT_HEADER, config } from "../config";
import { primaryTenantId } from "../services/company";
import { can, type Action, type Role } from "../lib/permissions";
import { forbidden, unauthorized } from "../lib/errors";
import { resolveSession } from "../services/auth";
import type { TenantSettings } from "../types";

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const session = await resolveSession(req.cookies?.[COOKIE_NAME] as string | undefined);
  if (!session) return next(unauthorized("Sign in required."));
  req.user = {
    id: session.id,
    email: session.email,
    displayName: session.display_name,
    isPlatformAdmin: Number(session.is_platform_admin) === 1,
    emailVerifiedAt: session.email_verified_at,
    mfaEnabled: Number(session.mfa_enabled) === 1,
    status: session.status,
  };
  next();
}

interface MembershipRow {
  role: Role;
  tenant_id: string;
  name: string;
  slug: string;
  plan_id: string;
  plan_name: string;
  status: string;
  trial_ends_at: string | null;
  settings_json: string;
}

export async function requireTenant(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (!req.user) return next(unauthorized());
  // Single-company mode always works against the one company workspace.
  const tenantId = config.singleCompany ? await primaryTenantId() : req.header(TENANT_HEADER);
  if (!tenantId) {
    return next(unauthorized("Select an organization (missing X-Tenant-Id header)."));
  }
  const membership = await get<MembershipRow>(
    `SELECT m.role, t.id AS tenant_id, t.name, t.slug, t.plan_id, p.name AS plan_name, t.status,
            t.trial_ends_at, t.settings_json
     FROM memberships m
     JOIN tenants t ON t.id = m.tenant_id
     JOIN plans p ON p.id = t.plan_id
     WHERE m.tenant_id = ? AND m.user_id = ? AND m.status = 'active'`,
    tenantId,
    req.user.id,
  );
  if (!membership) return next(forbidden("You are not an active member of this organization."));
  if (membership.status === "suspended") {
    return next(forbidden("This organization is suspended. Contact support."));
  }
  if (["cancelled", "past_due"].includes(membership.status) && !["GET", "HEAD"].includes(req.method)) {
    return next(
      forbidden(
        "This organization's subscription is not active. Read-only access is available until billing is resolved.",
      ),
    );
  }

  let settings: TenantSettings = {};
  try {
    settings = JSON.parse(membership.settings_json) as TenantSettings;
  } catch {
    settings = {};
  }

  req.tenant = {
    id: membership.tenant_id,
    name: membership.name,
    slug: membership.slug,
    planId: membership.plan_id,
    planName: membership.plan_name,
    status: membership.status,
    role: membership.role,
    settings,
    trialEndsAt: membership.trial_ends_at,
  };
  next();
}

export function requirePermission(action: Action) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.tenant) return next(unauthorized());
    if (!can(req.tenant.role, action)) {
      return next(
        forbidden(`Your role (${req.tenant.role.replace(/_/g, " ")}) cannot perform this action.`),
      );
    }
    next();
  };
}

export function requireAnyPermission(actions: Action[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.tenant) return next(unauthorized());
    if (!actions.some((action) => can(req.tenant!.role, action))) {
      return next(forbidden("Your role cannot perform this action."));
    }
    next();
  };
}

export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(unauthorized());
  if (!req.user.isPlatformAdmin) return next(forbidden("Platform administrator access required."));
  next();
}

export function tenantId(req: Request): string {
  if (!req.tenant) throw unauthorized();
  return req.tenant.id;
}
