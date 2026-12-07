import { Router } from "express";
import { z } from "zod";
import { all, get, run, tx } from "../db";
import { newId, nowIso, sha256, slugify, randomToken } from "../lib/crypto";
import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { ASSIGNABLE_ROLES, ROLE_LABELS, can, permissionsFor, toStoredRole, type Role } from "../lib/permissions";
import { config } from "../config";
import { parse, clientIp } from "../middleware/http";
import { requireAuth, requirePermission, requireTenant } from "../middleware/auth";
import { enqueueEmail, notifyRoles } from "../services/notifications";
import { recordAudit } from "../services/audit";
import {
  assertCanAddApprover,
  assertCanAddSeat,
  getLimits,
  getPlan,
  getSubscription,
  usageSnapshot,
} from "../services/usage";
import { listPlans } from "../services/usage";
import { liveDiscoveryStatus, testSearchProvider } from "../services/webDiscovery";
import { canBootstrapCompany } from "../services/company";
import { resolveSearchConfig, clearSearchIntegration, saveSearchIntegration } from "../services/searchConfig";

const router = Router();

const tenantSettingsSchema = z
  .object({
    notifyHighPriority: z.boolean().optional(),
    notifyWeeklyDigest: z.boolean().optional(),
    matchThresholdHigh: z.number().int().min(60).max(99).optional(),
    matchThresholdMedium: z.number().int().min(40).max(95).optional(),
    senderName: z.string().max(120).optional(),
    senderEmail: z.string().email().max(254).optional(),
  })
  .strict();

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name) || "workspace";
  let candidate = base;
  let counter = 2;
  while (await get("SELECT id FROM tenants WHERE slug = ?", candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

router.get("/", requireAuth, async (req, res) => {
  res.json({
    memberships: await all(
      `SELECT t.id, t.name, t.slug, t.plan_id, t.status, t.trial_ends_at, m.role, m.created_at
       FROM memberships m JOIN tenants t ON t.id = m.tenant_id
       WHERE m.user_id = ? AND m.status = 'active' ORDER BY t.name`,
      req.user!.id,
    ),
  });
});

router.post("/", requireAuth, async (req, res, next) => {
  try {
    if (config.singleCompany && !await canBootstrapCompany()) {
      throw forbidden("This installation runs a single company workspace. New organizations cannot be created.");
    }
    if (!req.user!.emailVerifiedAt) {
      throw forbidden("Verify your email address before creating an organization.");
    }
    const body = parse(
      z.object({
        name: z.string().trim().min(2).max(120),
        planId: z.enum(["starter", "growth", "professional", "enterprise"]).default("starter"),
      }),
      req.body,
    );
    const plan = await getPlan(body.planId);
    const timestamp = nowIso();
    const tenantId = newId("ten");
    const trialEnds = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    await tx(async () => {
      await run(
        `INSERT INTO tenants (id, name, slug, plan_id, status, trial_ends_at, data_region, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'trialing', ?, 'eu-west', ?, ?, ?)`,
        tenantId,
        body.name,
        await uniqueSlug(body.name),
        plan.id,
        trialEnds,
        JSON.stringify({ notifyHighPriority: true, notifyWeeklyDigest: true }),
        timestamp,
        timestamp,
      );
      await run(
        "INSERT INTO memberships (id, tenant_id, user_id, role, status, created_at) VALUES (?, ?, ?, 'owner', 'active', ?)",
        newId("mem"),
        tenantId,
        req.user!.id,
        timestamp,
      );
      await run(
        `INSERT INTO subscriptions (id, tenant_id, plan_id, status, provider, current_period_start, current_period_end, created_at, updated_at)
         VALUES (?, ?, ?, 'trialing', 'sandbox', ?, ?, ?, ?)`,
        newId("sub"),
        tenantId,
        plan.id,
        timestamp,
        periodEnd,
        timestamp,
        timestamp,
      );
      await recordAudit({
        tenantId,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "tenant.created",
        entityType: "tenant",
        entityId: tenantId,
        metadata: { name: body.name, planId: plan.id },
        ip: clientIp(req),
      });
    });

    res.status(201).json({
      tenant: await get("SELECT * FROM tenants WHERE id = ?", tenantId),
      role: "owner" as Role,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/current", requireAuth, requireTenant, async (req, res) => {
  const tenant = req.tenant!;
  const subscription = await getSubscription(tenant.id);
  const limits = await getLimits(tenant.id);
  const plan = await getPlan(tenant.planId);
  const usage = await usageSnapshot(tenant.id);
  res.json({
    tenant: {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      plan_id: tenant.planId,
      plan_name: tenant.planName,
      status: tenant.status,
      role: tenant.role,
      trial_ends_at: tenant.trialEndsAt,
      settings: tenant.settings,
    },
    plan: {
      ...plan,
      limits,
      features: JSON.parse(plan.features_json) as string[],
      limits_json: undefined,
      features_json: undefined,
    },
    subscription,
    usage: {
      ...usage,
      seatsIncludingPending: usage.seats + usage.pendingInvites,
      storageMb: Math.round((usage.storageBytes / (1024 * 1024)) * 10) / 10,
      scanCreditsLimit: limits.scanCreditsPerMonth,
      brandsLimit: limits.brands,
      assetsLimit: limits.assets,
      seatsLimit: limits.seats,
    },
    role: tenant.role,
    roleLabel: ROLE_LABELS[tenant.role],
    permissions: permissionsFor(tenant.role),
    platformAdmin: req.user!.isPlatformAdmin,
    demoMode: config.isDemo,
    singleCompany: config.singleCompany,
  });
});

router.patch("/current", requireAuth, requireTenant, requirePermission("org.manage"), async (req, res, next) => {
  try {
    const body = parse(
      z.object({
        name: z.string().trim().min(2).max(120).optional(),
        settings: tenantSettingsSchema.optional(),
      }),
      req.body,
    );
    const tenant = req.tenant!;
    const currentSettings = tenant.settings ?? {};
    const nextSettings = body.settings ? { ...currentSettings, ...body.settings } : currentSettings;
    if (
      nextSettings.matchThresholdHigh !== undefined &&
      nextSettings.matchThresholdMedium !== undefined &&
      nextSettings.matchThresholdMedium >= nextSettings.matchThresholdHigh
    ) {
      throw badRequest("The medium-priority threshold must be lower than the high-priority threshold.");
    }
    await run(
      "UPDATE tenants SET name = COALESCE(?, name), settings_json = ?, updated_at = ? WHERE id = ?",
      body.name ?? null,
      JSON.stringify(nextSettings),
      nowIso(),
      tenant.id,
    );
    await recordAudit({
      tenantId: tenant.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "tenant.settings.updated",
      entityType: "tenant",
      entityId: tenant.id,
      metadata: { changed: Object.keys(body) },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get("/audit", requireAuth, requireTenant, requirePermission("audit.view"), async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));
  const logs = (await all(
    `SELECT id, actor_id, actor_email, action, entity_type, entity_id, metadata_json, ip, created_at
     FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    req.tenant!.id,
    limit,
    offset,
  )).map((row: any) => ({ ...row, metadata: JSON.parse(row.metadata_json) }));
  const total = (await get<{ count: number }>("SELECT COUNT(*) AS count FROM audit_logs WHERE tenant_id = ?", req.tenant!.id))?.count ?? 0;
  res.json({ logs, total, limit, offset });
});

/* ---------------------------- search integration --------------------------- */

async function searchIntegrationResponse(tenantId: string) {
  const resolved = await resolveSearchConfig(tenantId);
  const platform = liveDiscoveryStatus();
  return {
    provider: resolved.provider,
    source: resolved.source,
    available: resolved.available,
    keyConfigured: resolved.keyConfigured,
    keyError: resolved.keyError,
    engineId: resolved.engineId,
    updatedAt: resolved.updatedAt,
    label: resolved.label,
    message: resolved.message,
    platform: {
      available: platform.searchAvailable,
      provider: platform.searchProvider,
      label: platform.searchProviderLabel,
      source: platform.searchSource,
    },
    providers: [
      { key: "serpapi", label: "SerpAPI (Google Lens) — last fallback after Serper.dev and SearchAPI.io" },
      { key: "bing", label: "Bing Web Search API" },
      { key: "google_cse", label: "Google Programmable Search" },
    ],
  };
}

router.get(
  "/current/search-integration",
  requireAuth,
  requireTenant,
  requirePermission("org.manage"),
  async (req, res) => {
    res.json({ integration: await searchIntegrationResponse(req.tenant!.id) });
  },
);

router.put(
  "/current/search-integration",
  requireAuth,
  requireTenant,
  requirePermission("org.manage"),
  async (req, res, next) => {
    try {
      const body = parse(
        z.object({
          provider: z.enum(["none", "serpapi", "bing", "google_cse"]),
          apiKey: z.string().trim().max(500).optional(),
          engineId: z.string().trim().max(200).optional(),
        }),
        req.body,
      );
      const updated = await saveSearchIntegration(req.tenant!.id, req.user!.id, body);
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "search.integration.updated",
        entityType: "search_integration",
        entityId: req.tenant!.id,
        metadata: { provider: body.provider, apiKeyProvided: Boolean(body.apiKey), engineIdProvided: Boolean(body.engineId) },
        ip: clientIp(req),
      });
      res.json({ integration: await searchIntegrationResponse(req.tenant!.id), available: updated.available });
    } catch (error) {
      next(error);
    }
  },
);

router.delete(
  "/current/search-integration",
  requireAuth,
  requireTenant,
  requirePermission("org.manage"),
  async (req, res, next) => {
    try {
      await clearSearchIntegration(req.tenant!.id);
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "search.integration.removed",
        entityType: "search_integration",
        entityId: req.tenant!.id,
        ip: clientIp(req),
      });
      res.json({ integration: await searchIntegrationResponse(req.tenant!.id) });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/current/search-integration/test",
  requireAuth,
  requireTenant,
  requirePermission("org.manage"),
  async (req, res, next) => {
    try {
      const body = parse(
        z.object({ query: z.string().trim().min(2).max(200).optional() }),
        req.body ?? {},
      );
      const resolved = await resolveSearchConfig(req.tenant!.id);
      if (!resolved.runtime) {
        throw badRequest(resolved.message || "Search API is not configured.");
      }
      const query = body.query || `"${req.tenant!.name}" product`;
      const result = await testSearchProvider(resolved.runtime, query);
      await recordAudit({
        tenantId: req.tenant!.id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "search.integration.tested",
        entityType: "search_integration",
        entityId: req.tenant!.id,
        metadata: { provider: resolved.provider, resultCount: result.resultCount },
        ip: clientIp(req),
      });
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  },
);

/* ---------------------------------- members -------------------------------- */

router.get("/members", requireAuth, requireTenant, requirePermission("members.view"), async (req, res) => {
  const members = await all(
    `SELECT m.id, m.user_id, m.role, m.status, m.created_at, u.email, u.display_name, u.email_verified_at,
            u.mfa_enabled, u.status AS user_status
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = ? ORDER BY CASE m.role
       WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 WHEN 'legal_approver' THEN 3 WHEN 'reviewer' THEN 4 ELSE 5 END, u.display_name`,
    req.tenant!.id,
  );
  const invitations = await all(
    `SELECT id, email, role, expires_at, accepted_at, created_at
     FROM invitations WHERE tenant_id = ? AND accepted_at IS NULL ORDER BY created_at DESC`,
    req.tenant!.id,
  );
  res.json({ members, invitations, canManage: can(req.tenant!.role, "members.manage") });
});

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: z.enum(ASSIGNABLE_ROLES),
});

async function createInvitation(tenantId: string, email: string, role: Role, invitedBy: string): Promise<{ token: string; id: string }> {
  await assertCanAddSeat(tenantId);
  if (role === "legal_approver") await assertCanAddApprover(tenantId);
  if (role === "owner" && !config.singleCompany) {
    throw badRequest("Invite owners through the ownership transfer process, not a standard invitation.");
  }
  const existingMember = await get(
    `SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND lower(u.email) = lower(?)`,
    tenantId,
    email,
  );
  if (existingMember) throw conflict("That person is already a member of this organization.");
  await run(
    "UPDATE invitations SET accepted_at = ? WHERE tenant_id = ? AND lower(email) = lower(?) AND accepted_at IS NULL",
    nowIso(),
    tenantId,
    email,
  );
  const token = randomToken(24);
  const invitationId = newId("inv");
  await run(
    `INSERT INTO invitations (id, tenant_id, email, role, token_hash, invited_by, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    invitationId,
    tenantId,
    email,
    role,
    sha256(token),
    invitedBy,
    new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    nowIso(),
  );
  return { token, id: invitationId };
}

function invitationEmail(tenantName: string, inviter: string, role: Role, token: string): { subject: string; body: string; url: string } {
  const url = `${config.appOrigin}/invite?token=${encodeURIComponent(token)}`;
  return {
    url,
    subject: `${inviter} invited you to ${tenantName} on BrandShield`,
    body: `${inviter} invited you to join ${tenantName} as ${ROLE_LABELS[role]}.\n\nAccept the invitation:\n${url}\n\nThis invitation expires in 7 days. If you were not expecting it, you can ignore this email.`,
  };
}

router.post("/invitations", requireAuth, requireTenant, requirePermission("members.manage"), async (req, res, next) => {
  try {
    const body = parse(inviteSchema, req.body);
    const storedRole = toStoredRole(body.role);
    const { token, id } = await createInvitation(req.tenant!.id, body.email, storedRole, req.user!.id);
    const mail = invitationEmail(req.tenant!.name, req.user!.displayName, storedRole, token);
    await enqueueEmail({
      tenantId: req.tenant!.id,
      to: body.email,
      subject: mail.subject,
      body: mail.body,
      template: "member_invitation",
    });
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "member.invited",
      entityType: "invitation",
      entityId: id,
      metadata: { email: body.email, role: storedRole },
      ip: clientIp(req),
    });
    res.status(201).json({ id, ...(config.isDemo ? { devInviteUrl: mail.url } : {}) });
  } catch (error) {
    next(error);
  }
});

router.delete("/invitations/:id", requireAuth, requireTenant, requirePermission("members.manage"), async (req, res, next) => {
  try {
    const invite = await get<{ id: string; email: string }>(
      "SELECT id, email FROM invitations WHERE id = ? AND tenant_id = ? AND accepted_at IS NULL",
      req.params.id,
      req.tenant!.id,
    );
    if (!invite) throw notFound("Invitation not found.");
    await run("UPDATE invitations SET accepted_at = ? WHERE id = ?", nowIso(), invite.id);
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "invitation.revoked",
      entityType: "invitation",
      entityId: invite.id,
      metadata: { email: invite.email },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.patch("/members/:id", requireAuth, requireTenant, requirePermission("members.manage"), async (req, res, next) => {
  try {
    const body = parse(
      z.object({
        role: z.enum(ASSIGNABLE_ROLES).optional(),
        status: z.enum(["active", "suspended"]).optional(),
      }),
      req.body,
    );
    const newRole = body.role ? toStoredRole(body.role) : undefined;
    const membership = await get<{ id: string; user_id: string; role: Role; status: string; email: string }>(
      `SELECT m.id, m.user_id, m.role, m.status, u.email FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.id = ? AND m.tenant_id = ?`,
      req.params.id,
      req.tenant!.id,
    );
    if (!membership) throw notFound("Member not found.");
    if (membership.user_id === req.user!.id && newRole && newRole !== "owner" && membership.role === "owner") {
      throw badRequest(
        config.singleCompany
          ? "You cannot remove your own Admin access. Ask another Admin to change your role."
          : "Transfer ownership to another member before changing your own owner role.",
      );
    }
    if (membership.role === "owner" && ((newRole !== undefined && newRole !== "owner") || body.status === "suspended")) {
      const owners = (await get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM memberships WHERE tenant_id = ? AND role = 'owner' AND status = 'active'",
        req.tenant!.id,
      ))?.count ?? 0;
      if (owners <= 1) throw badRequest("An organization must keep at least one active owner.");
    }
    if (newRole === "legal_approver" && membership.role !== "legal_approver") {
      await assertCanAddApprover(req.tenant!.id);
    }
    await run(
      "UPDATE memberships SET role = COALESCE(?, role), status = COALESCE(?, status) WHERE id = ?",
      newRole ?? null,
      body.status ?? null,
      membership.id,
    );
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "member.updated",
      entityType: "membership",
      entityId: membership.id,
      metadata: { email: membership.email, before: { role: membership.role, status: membership.status }, after: { ...body, role: newRole ?? undefined } },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.delete("/members/:id", requireAuth, requireTenant, requirePermission("members.manage"), async (req, res, next) => {
  try {
    const membership = await get<{ id: string; user_id: string; role: Role; email: string }>(
      `SELECT m.id, m.user_id, m.role, u.email FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.id = ? AND m.tenant_id = ?`,
      req.params.id,
      req.tenant!.id,
    );
    if (!membership) throw notFound("Member not found.");
    if (membership.role === "owner") {
      const owners = (await get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM memberships WHERE tenant_id = ? AND role = 'owner' AND status = 'active'",
        req.tenant!.id,
      ))?.count ?? 0;
      if (owners <= 1) throw badRequest("An organization must keep at least one active owner.");
    }
    if (config.singleCompany && membership.user_id === req.user!.id) throw badRequest("You cannot remove yourself.");
    await run("DELETE FROM memberships WHERE id = ?", membership.id);
    await recordAudit({
      tenantId: req.tenant!.id,
      actor: { id: req.user!.id, email: req.user!.email },
      action: "member.removed",
      entityType: "membership",
      entityId: membership.id,
      metadata: { email: membership.email, role: membership.role },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/* ------------------------------- invitations ------------------------------- */

export const invitationRouter = Router();

invitationRouter.get("/:token", async (req, res) => {
  const row = await get<{
    id: string;
    email: string;
    role: Role;
    expires_at: string;
    accepted_at: string | null;
    tenant_name: string;
  }>(
    `SELECT i.id, i.email, i.role, i.expires_at, i.accepted_at, t.name AS tenant_name
     FROM invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ?`,
    sha256(req.params.token),
  );
  if (!row || row.accepted_at || new Date(row.expires_at) < new Date()) {
    res.status(404).json({ error: { code: "not_found", message: "This invitation is invalid or has expired." } });
    return;
  }
  const [local, domain] = row.email.split("@");
  res.json({
    invitation: {
      email: row.email,
      maskedEmail: `${local.slice(0, 2)}${"•".repeat(Math.max(2, local.length - 2))}@${domain}`,
      role: row.role,
      roleLabel: ROLE_LABELS[row.role],
      tenantName: row.tenant_name,
      expiresAt: row.expires_at,
    },
  });
});

invitationRouter.post("/:token/accept", requireAuth, async (req, res, next) => {
  try {
    if (!req.user!.emailVerifiedAt) throw forbidden("Verify your email address before accepting an invitation.");
    const row = await get<{
      id: string;
      tenant_id: string;
      email: string;
      role: Role;
      expires_at: string;
      accepted_at: string | null;
      tenant_name: string;
    }>(
      `SELECT i.id, i.tenant_id, i.email, i.role, i.expires_at, i.accepted_at, t.name AS tenant_name
       FROM invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ?`,
      sha256(req.params.token),
    );
    if (!row || row.accepted_at || new Date(row.expires_at) < new Date()) {
      throw notFound("This invitation is invalid or has expired.");
    }
    if (row.email.toLowerCase() !== req.user!.email.toLowerCase()) {
      throw forbidden("This invitation was issued to a different email address.");
    }
    await tx(async () => {
      const existing = await get<{ id: string }>(
        "SELECT id FROM memberships WHERE tenant_id = ? AND user_id = ?",
        row.tenant_id,
        req.user!.id,
      );
      if (existing) {
        await run("UPDATE memberships SET role = ?, status = 'active' WHERE id = ?", row.role, existing.id);
      } else {
        await assertCanAddSeat(row.tenant_id);
        if (row.role === "legal_approver") await assertCanAddApprover(row.tenant_id);
        await run(
          "INSERT INTO memberships (id, tenant_id, user_id, role, status, invited_by, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
          newId("mem"),
          row.tenant_id,
          req.user!.id,
          row.role,
          null,
          nowIso(),
        );
      }
      await run("UPDATE invitations SET accepted_at = ? WHERE id = ?", nowIso(), row.id);
      await recordAudit({
        tenantId: row.tenant_id,
        actor: { id: req.user!.id, email: req.user!.email },
        action: "invitation.accepted",
        entityType: "invitation",
        entityId: row.id,
        metadata: { role: row.role },
        ip: clientIp(req),
      });
    });
    await notifyRoles(
      row.tenant_id,
      {
        type: "member.joined",
        title: `${req.user!.displayName} joined ${row.tenant_name}`,
        body: `They accepted an invitation as ${ROLE_LABELS[row.role]}.`,
        link: "/settings/members",
      },
      { roles: ["owner", "manager"] },
    );
    res.json({ ok: true, tenantId: row.tenant_id, role: row.role });
  } catch (error) {
    next(error);
  }
});

export const plansRouter = Router();
plansRouter.get("/", async (_req, res) => {
  res.json({ plans: await listPlans() });
});

export default router;
