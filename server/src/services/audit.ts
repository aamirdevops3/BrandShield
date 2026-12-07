import { all, get, run } from "../db";
import { newId, nowIso } from "../lib/crypto";

export interface AuditActor {
  id: string;
  email: string;
}

export interface AuditInput {
  tenantId?: string | null;
  actor?: AuditActor | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  await run(
    `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_email, action, entity_type, entity_id, metadata_json, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId("aud"),
    input.tenantId ?? null,
    input.actor?.id ?? null,
    input.actor?.email ?? null,
    input.action,
    input.entityType,
    input.entityId ?? null,
    JSON.stringify(input.metadata ?? {}),
    input.ip ?? null,
    nowIso(),
  );
}

export interface AuditRow {
  id: string;
  tenant_id: string | null;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata_json: string;
  ip: string | null;
  created_at: string;
}

export async function listAudit(tenantId: string, limit = 100, offset = 0): Promise<AuditRow[]> {
  return await all<AuditRow>(
    `SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    tenantId,
    limit,
    offset,
  );
}

export async function auditForEntity(
  tenantId: string,
  entityType: string,
  entityId: string,
  limit = 200,
): Promise<AuditRow[]> {
  return await all<AuditRow>(
    `SELECT * FROM audit_logs WHERE tenant_id = ? AND entity_type = ? AND entity_id = ?
     ORDER BY created_at DESC LIMIT ?`,
    tenantId,
    entityType,
    entityId,
    limit,
  );
}

export async function countAudit(tenantId: string): Promise<number> {
  return (await get<{ count: number }>("SELECT COUNT(*) AS count FROM audit_logs WHERE tenant_id = ?", tenantId))?.count ?? 0;
}
