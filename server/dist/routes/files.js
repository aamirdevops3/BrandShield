"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.publicRouter = void 0;
const express_1 = require("express");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const zod_1 = require("zod");
const db_1 = require("../db");
const config_1 = require("../config");
const crypto_1 = require("../lib/crypto");
const errors_1 = require("../lib/errors");
const http_1 = require("../middleware/http");
const auth_1 = require("../services/auth");
const storage_1 = require("../services/storage");
const audit_1 = require("../services/audit");
const express_rate_limit_1 = require("express-rate-limit");
const router = (0, express_1.Router)();
/**
 * Cookie-authenticated private file preview. The tenant is derived from the
 * storage key and membership is checked before any bytes are served. Tenant
 * images can therefore be used in <img> tags without leaking cross-tenant data.
 */
router.get("/view", (req, res, next) => {
    try {
        const session = (0, auth_1.resolveSession)(req.cookies?.[config_1.COOKIE_NAME]);
        if (!session)
            throw (0, errors_1.unauthorized)("Sign in to view this file.");
        const key = String(req.query.key ?? "");
        if (!key.startsWith("tenants/"))
            throw (0, errors_1.badRequest)("Invalid file key.");
        const tenantId = key.split("/")[1];
        const membership = (0, db_1.get)("SELECT id FROM memberships WHERE tenant_id = ? AND user_id = ? AND status = 'active'", tenantId, session.id);
        if (!membership)
            throw (0, errors_1.notFound)("File not found.");
        const filePath = (0, storage_1.absolutePath)(key);
        if (!node_fs_1.default.existsSync(filePath))
            throw (0, errors_1.notFound)("File not found.");
        const ext = node_path_1.default.extname(key).toLowerCase();
        const wantsDownload = req.query.download === "1";
        if (ext === ".html") {
            // Never render captured third-party HTML on the application origin.
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.setHeader("Content-Disposition", `attachment; filename="${node_path_1.default.basename(key)}.txt"`);
        }
        else {
            res.setHeader("Content-Type", (0, storage_1.contentTypeForKey)(key));
            res.setHeader("Content-Disposition", `${wantsDownload ? "attachment" : "inline"}; filename="${node_path_1.default.basename(key)}"`);
        }
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, max-age=300");
        node_fs_1.default.createReadStream(filePath).pipe(res);
    }
    catch (error) {
        next(error);
    }
});
router.get("/download", (req, res, next) => {
    try {
        const token = String(req.query.token ?? "");
        const payload = (0, storage_1.verifyDownload)(token);
        const filePath = (0, storage_1.absolutePath)(payload.key);
        if (!node_fs_1.default.existsSync(filePath))
            throw (0, errors_1.notFound)("File not found.");
        const filename = (payload.filename ?? node_path_1.default.basename(payload.key)).replace(/["\r\n]/g, "");
        res.setHeader("Content-Type", (0, storage_1.contentTypeForKey)(payload.key));
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        (0, audit_1.recordAudit)({
            tenantId: payload.tenantId,
            actor: { id: payload.userId, email: "signed-download" },
            action: "file.download",
            entityType: "file",
            entityId: payload.key,
            metadata: { filename },
            ip: req.ip ?? null,
        });
        node_fs_1.default.createReadStream(filePath).pipe(res);
    }
    catch (error) {
        next(error);
    }
});
/* Public abuse-report intake. Rate-limited because it is unauthenticated. */
exports.publicRouter = (0, express_1.Router)();
const abuseLimiter = (0, express_rate_limit_1.rateLimit)({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === "test",
});
exports.publicRouter.post("/abuse-reports", abuseLimiter, (req, res, next) => {
    try {
        const body = (0, http_1.parse)(zod_1.z.object({
            reporterEmail: zod_1.z.string().trim().email().max(254),
            subject: zod_1.z.string().trim().min(3).max(200),
            details: zod_1.z.string().trim().min(10).max(5000),
            tenantSlug: zod_1.z.string().trim().max(100).optional(),
        }), req.body);
        const tenant = body.tenantSlug
            ? (0, db_1.get)("SELECT id FROM tenants WHERE slug = ?", body.tenantSlug)
            : undefined;
        const id = (0, crypto_1.newId)("abuse");
        (0, db_1.run)(`INSERT INTO abuse_reports (id, tenant_id, reporter_email, subject, details, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`, id, tenant?.id ?? null, body.reporterEmail, body.subject, body.details, (0, crypto_1.nowIso)(), (0, crypto_1.nowIso)());
        res.status(201).json({
            ok: true,
            message: "Your report has been received for review. This is not a legal notice channel and does not create an attorney-client relationship.",
        });
    }
    catch (error) {
        next(error);
    }
});
/**
 * Short-lived signed link so an external visual-search provider (SerpApi Google
 * Lens) can fetch a protected asset image. The signed token is the credential.
 */
exports.publicRouter.get("/asset/:token", (req, res, next) => {
    try {
        const payload = (0, storage_1.verifyDownload)(String(req.params.token ?? "").replace(/\.(jpe?g|png|webp)$/i, ""));
        const filePath = (0, storage_1.absolutePath)(payload.key);
        if (!node_fs_1.default.existsSync(filePath))
            throw (0, errors_1.notFound)("File not found.");
        res.setHeader("Content-Type", (0, storage_1.contentTypeForKey)(payload.key));
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        node_fs_1.default.createReadStream(filePath).pipe(res);
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=files.js.map