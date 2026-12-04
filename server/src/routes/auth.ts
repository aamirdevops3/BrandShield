import { Router } from "express";
import { z } from "zod";
import { get, run } from "../db";
import { COOKIE_NAME } from "../config";
import { config } from "../config";
import { newId as id, nowIso, sha256 } from "../lib/crypto";
import {
  passwordProblems,
  verifyPassword,
  hashPassword,
  generateTotpSecret,
  verifyTotp,
  totpUri,
} from "../lib/passwords";
import { AppError, badRequest, conflict, forbidden, unauthorized } from "../lib/errors";
import { canBootstrapCompany, createCompanyWithAdmin } from "../services/company";
import { parse, clientIp } from "../middleware/http";
import { requireAuth } from "../middleware/auth";
import {
  consumeEmailToken,
  createEmailToken,
  createSession,
  createUser,
  destroyAllSessions,
  destroySession,
  findUserByEmail,
  findUserById,
  listMembershipsForUser,
  publicUser,
  sessionCookieOptions,
  issueMfaChallenge,
  verifyMfaChallenge,
} from "../services/auth";
import { enqueueEmail, notifyUser } from "../services/notifications";
import { recordAudit } from "../services/audit";

const router = Router();

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const passwordSchema = z.string().min(12).max(200);

const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(2).max(120),
  inviteToken: z.string().min(10).optional(),
});

function sendVerificationEmail(user: { id: string; email: string; display_name: string }): string {
  const token = createEmailToken(user.id, "verify_email");
  const url = `${config.appOrigin}/verify-email?token=${encodeURIComponent(token)}`;
  enqueueEmail({
    to: user.email,
    subject: "Verify your BrandShield email",
    body: `Hello ${user.display_name},\n\nVerify your email address to create your organization:\n${url}\n\nThis link expires in 24 hours. If you did not create an account, ignore this email.`,
    template: "verify_email",
  });
  return url;
}

router.post("/register", (req, res, next) => {
  try {
    const body = parse(registerSchema, req.body);
    // Single-company mode: sign-up is by invitation only, except for the very
    // first account, which creates the company and becomes its Admin.
    const bootstrap = canBootstrapCompany();
    if (config.singleCompany && !bootstrap && !body.inviteToken) {
      throw forbidden("Registration is by invitation only. Ask an administrator to invite you.");
    }
    const problems = passwordProblems(body.password);
    if (problems.length > 0) {
      throw new AppError(422, "validation_failed", "Choose a stronger password.", problems.map((p) => ({ path: "password", message: p })));
    }
    if (findUserByEmail(body.email)) {
      throw conflict("An account with that email already exists. Try signing in.");
    }
    const user = createUser({
      email: body.email,
      passwordHash: hashPassword(body.password),
      displayName: body.displayName,
    });
    const verifyUrl = sendVerificationEmail(user);
    if (bootstrap) createCompanyWithAdmin(user.id);

    let acceptedInvite = false;
    if (body.inviteToken) {
      const invitation = get<{
        id: string;
        tenant_id: string;
        email: string;
        role: string;
        expires_at: string;
        accepted_at: string | null;
      }>(
        "SELECT id, tenant_id, email, role, expires_at, accepted_at FROM invitations WHERE token_hash = ?",
        sha256(body.inviteToken),
      );
      if (
        invitation &&
        !invitation.accepted_at &&
        new Date(invitation.expires_at) > new Date() &&
        invitation.email.toLowerCase() === body.email
      ) {
        run(
          "INSERT OR IGNORE INTO memberships (id, tenant_id, user_id, role, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)",
          id("mem"),
          invitation.tenant_id,
          user.id,
          invitation.role,
          nowIso(),
        );
        run("UPDATE invitations SET accepted_at = ? WHERE id = ?", nowIso(), invitation.id);
        acceptedInvite = true;
      }
    }

    const session = createSession(user.id, { userAgent: req.header("user-agent"), ip: clientIp(req) ?? undefined });
    res.cookie(COOKIE_NAME, session.token, sessionCookieOptions());
    recordAudit({
      actor: { id: user.id, email: user.email },
      action: "auth.register",
      entityType: "user",
      entityId: user.id,
      metadata: { acceptedInvite },
      ip: clientIp(req),
    });
    res.status(201).json({
      user: publicUser(user),
      memberships: listMembershipsForUser(user.id),
      verified: false,
      ...(config.isDemo ? { devVerifyUrl: verifyUrl } : {}),
      acceptedInvite,
    });
  } catch (error) {
    next(error);
  }
});

// Accepts an email address or a plain username (e.g. the default "Admin" account).
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(200),
});

router.post("/login", (req, res, next) => {
  try {
    const body = parse(loginSchema, req.body);
    const user = findUserByEmail(body.email);
    if (!user || !verifyPassword(body.password, user.password_hash)) {
      recordAudit({
        action: "auth.login.failed",
        entityType: "user",
        metadata: { email: body.email },
        ip: clientIp(req),
      });
      throw unauthorized("Username/email or password is incorrect.");
    }
    if (user.status !== "active") {
      throw new AppError(403, "forbidden", "This account is suspended. Contact your administrator.");
    }
    if (Number(user.mfa_enabled) === 1) {
      const challenge = issueMfaChallenge(user.id);
      res.json({ mfaRequired: true, challenge });
      return;
    }
    const session = createSession(user.id, { userAgent: req.header("user-agent"), ip: clientIp(req) ?? undefined });
    res.cookie(COOKIE_NAME, session.token, sessionCookieOptions());
    recordAudit({
      actor: { id: user.id, email: user.email },
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
      ip: clientIp(req),
    });
    res.json({ user: publicUser(user), memberships: listMembershipsForUser(user.id) });
  } catch (error) {
    next(error);
  }
});

router.post("/mfa", (req, res, next) => {
  try {
    const body = parse(
      z.object({ challenge: z.string().min(10), code: z.string().min(6).max(8) }),
      req.body,
    );
    const userId = verifyMfaChallenge(body.challenge);
    const user = findUserById(userId);
    if (!user || !user.mfa_secret || Number(user.mfa_enabled) !== 1) {
      throw unauthorized("Multi-factor authentication is not configured. Sign in again.");
    }
    if (!verifyTotp(user.mfa_secret, body.code)) {
      throw unauthorized("That verification code is not valid. Check the time on your authenticator and try again.");
    }
    const session = createSession(user.id, { userAgent: req.header("user-agent"), ip: clientIp(req) ?? undefined });
    res.cookie(COOKIE_NAME, session.token, sessionCookieOptions());
    recordAudit({
      actor: { id: user.id, email: user.email },
      action: "auth.login.mfa",
      entityType: "user",
      entityId: user.id,
      ip: clientIp(req),
    });
    res.json({ user: publicUser(user), memberships: listMembershipsForUser(user.id) });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", (req, res) => {
  destroySession(req.cookies?.[COOKIE_NAME]);
  res.clearCookie(COOKIE_NAME, { path: "/" });
  res.json({ ok: true });
});

router.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user, memberships: listMembershipsForUser(req.user!.id) });
});

const tokenSchema = z.object({ token: z.string().min(10) });

router.post("/verify-email", (req, res, next) => {
  try {
    const body = parse(tokenSchema, req.body);
    const { userId } = consumeEmailToken(body.token, "verify_email");
    run("UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?", nowIso(), nowIso(), userId);
    recordAudit({
      actor: req.user ? { id: req.user.id, email: req.user.email } : null,
      action: "auth.email.verified",
      entityType: "user",
      entityId: userId,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/resend-verification", requireAuth, (req, res, next) => {
  try {
    if (req.user!.emailVerifiedAt) throw badRequest("Your email is already verified.");
    const user = findUserById(req.user!.id);
    if (!user) throw unauthorized();
    const url = sendVerificationEmail(user);
    res.json({ ok: true, ...(config.isDemo ? { devVerifyUrl: url } : {}) });
  } catch (error) {
    next(error);
  }
});

router.post("/forgot-password", (req, res, next) => {
  try {
    const body = parse(z.object({ email: emailSchema }), req.body);
    const user = findUserByEmail(body.email);
    let devResetUrl: string | undefined;
    if (user) {
      const token = createEmailToken(user.id, "reset_password");
      const url = `${config.appOrigin}/reset-password?token=${encodeURIComponent(token)}`;
      enqueueEmail({
        to: user.email,
        subject: "Reset your BrandShield password",
        body: `Hello ${user.display_name},\n\nUse this link to choose a new password:\n${url}\n\nThis link expires in 60 minutes. If you did not request a reset, you can ignore this email.`,
        template: "reset_password",
      });
      if (config.isDemo) devResetUrl = url;
    }
    res.json({
      ok: true,
      message: "If an account exists for that email, a reset link has been sent.",
      ...(devResetUrl ? { devResetUrl } : {}),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/reset-password", (req, res, next) => {
  try {
    const body = parse(
      z.object({ token: z.string().min(10), password: passwordSchema }),
      req.body,
    );
    const problems = passwordProblems(body.password);
    if (problems.length > 0) {
      throw new AppError(422, "validation_failed", "Choose a stronger password.", problems.map((p) => ({ path: "password", message: p })));
    }
    const { userId } = consumeEmailToken(body.token, "reset_password");
    run("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", hashPassword(body.password), nowIso(), userId);
    run("DELETE FROM sessions WHERE user_id = ?", userId);
    recordAudit({
      action: "auth.password.reset",
      entityType: "user",
      entityId: userId,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/change-password", requireAuth, (req, res, next) => {
  try {
    const body = parse(
      z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }),
      req.body,
    );
    const user = findUserById(req.user!.id);
    if (!user || !verifyPassword(body.currentPassword, user.password_hash)) {
      throw unauthorized("Your current password is incorrect.");
    }
    const problems = passwordProblems(body.newPassword);
    if (problems.length > 0) {
      throw new AppError(422, "validation_failed", "Choose a stronger password.", problems.map((p) => ({ path: "newPassword", message: p })));
    }
    run("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", hashPassword(body.newPassword), nowIso(), user.id);
    run("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", user.id, sha256(req.cookies?.[COOKIE_NAME] ?? ""));
    recordAudit({
      actor: { id: user.id, email: user.email },
      action: "auth.password.changed",
      entityType: "user",
      entityId: user.id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/mfa/setup", requireAuth, (req, res, next) => {
  try {
    const secret = generateTotpSecret();
    run("UPDATE users SET mfa_secret = ?, updated_at = ? WHERE id = ?", secret, nowIso(), req.user!.id);
    res.json({ secret, uri: totpUri(secret, req.user!.email) });
  } catch (error) {
    next(error);
  }
});

router.post("/mfa/enable", requireAuth, (req, res, next) => {
  try {
    const body = parse(z.object({ code: z.string().min(6).max(8) }), req.body);
    const user = findUserById(req.user!.id);
    if (!user?.mfa_secret) throw badRequest("Start the MFA setup first.");
    if (!verifyTotp(user.mfa_secret, body.code)) throw badRequest("That code is not valid. Try the current code.");
    run("UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?", nowIso(), user.id);
    recordAudit({
      actor: { id: user.id, email: user.email },
      action: "auth.mfa.enabled",
      entityType: "user",
      entityId: user.id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/mfa/disable", requireAuth, (req, res, next) => {
  try {
    const body = parse(z.object({ password: z.string().min(1) }), req.body);
    const user = findUserById(req.user!.id);
    if (!user || !verifyPassword(body.password, user.password_hash)) {
      throw unauthorized("Your password is incorrect.");
    }
    run("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, updated_at = ? WHERE id = ?", nowIso(), user.id);
    const membership = get<{ tenant_id: string }>("SELECT tenant_id FROM memberships WHERE user_id = ? LIMIT 1", user.id);
    if (membership) {
      notifyUser({
        tenantId: membership.tenant_id,
        userId: user.id,
        type: "security.mfa_disabled",
        title: "Multi-factor authentication disabled",
        body: "MFA was disabled on your account. If this was not you, reset your password immediately.",
      });
    }
    recordAudit({
      actor: { id: user.id, email: user.email },
      action: "auth.mfa.disabled",
      entityType: "user",
      entityId: user.id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

export default router;
