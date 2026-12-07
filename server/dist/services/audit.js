"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordAudit = recordAudit;
exports.listAudit = listAudit;
exports.auditForEntity = auditForEntity;
exports.countAudit = countAudit;
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
async function recordAudit(input) {
    await (0, db_1.run)(`INSERT INTO audit_logs (id, tenant_id, actor_id, actor_email, action, entity_type, entity_id, metadata_json, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, (0, crypto_1.newId)("aud"), input.tenantId ?? null, input.actor?.id ?? null, input.actor?.email ?? null, input.action, input.entityType, input.entityId ?? null, JSON.stringify(input.metadata ?? {}), input.ip ?? null, (0, crypto_1.nowIso)());
}
async function listAudit(tenantId, limit = 100, offset = 0) {
    return await (0, db_1.all)(`SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`, tenantId, limit, offset);
}
async function auditForEntity(tenantId, entityType, entityId, limit = 200) {
    return await (0, db_1.all)(`SELECT * FROM audit_logs WHERE tenant_id = ? AND entity_type = ? AND entity_id = ?
     ORDER BY created_at DESC LIMIT ?`, tenantId, entityType, entityId, limit);
}
async function countAudit(tenantId) {
    return (await (0, db_1.get)("SELECT COUNT(*) AS count FROM audit_logs WHERE tenant_id = ?", tenantId))?.count ?? 0;
}
//# sourceMappingURL=audit.js.map