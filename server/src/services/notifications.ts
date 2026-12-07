import { all, get, run } from "../db";
import { newId, nowIso } from "../lib/crypto";
import type { Role } from "../lib/permissions";

export interface EmailMessage {
  tenantId?: string | null;
  to: string;
  subject: string;
  body: string;
  template: string;
}

/**
 * Transactional email adapter. The default "outbox" adapter stores messages in
 * the database so local development and tests never send real email. A
 * production adapter (SES/Postmark/etc.) must verify the sending domain.
 */
export async function enqueueEmail(message: EmailMessage): Promise<string> {
  const id = newId("eml");
  await run(
    `INSERT INTO email_outbox (id, tenant_id, to_email, subject, body, template, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)`,
    id,
    message.tenantId ?? null,
    message.to,
    message.subject,
    message.body,
    message.template,
    nowIso(),
  );
  return id;
}

export interface NotificationInput {
  tenantId: string;
  userId: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
}

export async function notifyUser(input: NotificationInput): Promise<string> {
  const id = newId("ntf");
  await run(
    `INSERT INTO notifications (id, tenant_id, user_id, type, title, body, link, delivery_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'in_app', ?)`,
    id,
    input.tenantId,
    input.userId,
    input.type,
    input.title,
    input.body ?? null,
    input.link ?? null,
    nowIso(),
  );
  return id;
}

interface NotifyOptions {
  roles?: Role[];
  email?: { subject: string; body: string; template: string };
  excludeUserId?: string;
}

export async function notifyRoles(tenantId: string, input: Omit<NotificationInput, "tenantId" | "userId">, options: NotifyOptions = {}): Promise<number> {
  const roles = options.roles ?? ["owner", "manager", "reviewer", "legal_approver"];
  const placeholders = roles.map(() => "?").join(",");
  const members = await all<{ user_id: string; email: string; display_name: string; notification_prefs_json: string }>(
    `SELECT m.user_id, u.email, u.display_name, u.notification_prefs_json
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = ? AND m.status = 'active' AND u.status = 'active' AND m.role IN (${placeholders})`,
    tenantId,
    ...roles,
  );
  let count = 0;
  for (const member of members) {
    if (options.excludeUserId && member.user_id === options.excludeUserId) continue;
    await notifyUser({ ...input, tenantId, userId: member.user_id });
    count += 1;
    if (options.email) {
      let prefs: { emailNotifications?: boolean } = {};
      try {
        prefs = JSON.parse(member.notification_prefs_json) as { emailNotifications?: boolean };
      } catch {
        prefs = {};
      }
      if (prefs.emailNotifications !== false) {
        await enqueueEmail({
          tenantId,
          to: member.email,
          subject: options.email.subject,
          body: options.email.body,
          template: options.email.template,
        });
      }
    }
  }
  return count;
}

export async function notifyHighPriorityDetection(
  tenantId: string,
  brandName: string,
  matchId: string,
  score: number,
): Promise<void> {
  const settingsRow = await get<{ settings_json: string }>("SELECT settings_json FROM tenants WHERE id = ?", tenantId);
  let settings: { notifyHighPriority?: boolean } = {};
  try {
    settings = JSON.parse(settingsRow?.settings_json ?? "{}") as { notifyHighPriority?: boolean };
  } catch {
    settings = {};
  }
  if (settings.notifyHighPriority === false) return;
  await notifyRoles(
    tenantId,
    {
      type: "detection.high_priority",
      title: `High-priority candidate match for ${brandName}`,
      body: `A new discovery candidate scored ${score}/100 similarity. This is a lead requiring human review — not a legal finding.`,
      link: `/detections/${matchId}`,
    },
    { roles: ["owner", "manager", "reviewer"], email: undefined },
  );
}

export async function listNotifications(userId: string, tenantId: string, limit = 30): Promise<Record<string, unknown>[]> {
  return await all(
    `SELECT * FROM notifications WHERE user_id = ? AND tenant_id = ? ORDER BY created_at DESC LIMIT ?`,
    userId,
    tenantId,
    limit,
  );
}

export async function countUnread(userId: string, tenantId: string): Promise<number> {
  return (
    (await get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND tenant_id = ? AND read_at IS NULL",
      userId,
      tenantId,
    ))?.count ?? 0
  );
}
