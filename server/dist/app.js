"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApp = createApp;
require("express-async-errors");
const express_1 = __importDefault(require("express"));
const helmet_1 = __importDefault(require("helmet"));
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const config_1 = require("./config");
const http_1 = require("./middleware/http");
const auth_1 = __importDefault(require("./routes/auth"));
const tenants_1 = __importStar(require("./routes/tenants"));
const brands_1 = __importDefault(require("./routes/brands"));
const assets_1 = __importDefault(require("./routes/assets"));
const scans_1 = __importDefault(require("./routes/scans"));
const matches_1 = __importDefault(require("./routes/matches"));
const requests_1 = __importDefault(require("./routes/requests"));
const reports_1 = __importDefault(require("./routes/reports"));
const billing_1 = __importDefault(require("./routes/billing"));
const notifications_1 = __importDefault(require("./routes/notifications"));
const admin_1 = __importDefault(require("./routes/admin"));
const files_1 = __importStar(require("./routes/files"));
const db_1 = require("./db");
const company_1 = require("./services/company");
const scheduler_1 = require("./services/scheduler");
function createApp() {
    const app = (0, express_1.default)();
    app.set("trust proxy", 1);
    app.disable("x-powered-by");
    app.use((0, helmet_1.default)({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", "data:", "blob:"],
                fontSrc: ["'self'", "data:"],
                connectSrc: ["'self'"],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"],
                frameSrc: ["'none'"],
            },
        },
        crossOriginResourcePolicy: { policy: "same-origin" },
        hsts: config_1.config.isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
        referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    }));
    app.use(http_1.requestIdMiddleware);
    app.use((0, cookie_parser_1.default)());
    app.use(express_1.default.json({ limit: "1mb" }));
    app.use(express_1.default.urlencoded({ extended: false, limit: "1mb" }));
    app.use((req, res, next) => {
        if (!req.path.startsWith("/api"))
            return next();
        const started = Date.now();
        const requestPath = req.originalUrl.split("?")[0];
        if (config_1.config.isTest)
            return next();
        res.on("finish", () => {
            // Structured access log without claimant content or query strings.
            console.log(JSON.stringify({
                level: "info",
                requestId: req.requestId,
                method: req.method,
                path: requestPath,
                status: res.statusCode,
                ms: Date.now() - started,
            }));
        });
        next();
    });
    const authLimiter = (0, express_rate_limit_1.default)({
        windowMs: 15 * 60 * 1000,
        limit: 120,
        standardHeaders: true,
        legacyHeaders: false,
        skipSuccessfulRequests: true,
        skip: () => config_1.config.isTest,
        message: { error: { code: "rate_limited", message: "Too many attempts. Wait a few minutes and try again." } },
    });
    const credentialLimiter = (0, express_rate_limit_1.default)({
        windowMs: 15 * 60 * 1000,
        limit: 30,
        standardHeaders: true,
        legacyHeaders: false,
        skipSuccessfulRequests: true,
        skip: () => config_1.config.isTest,
        message: { error: { code: "rate_limited", message: "Too many attempts. Wait a few minutes and try again." } },
    });
    app.get("/api/health", async (_req, res) => {
        res.json({
            ok: await (0, db_1.pingDb)(),
            version: "0.1.0",
            env: config_1.config.env,
            mockDiscovery: config_1.config.mockDiscovery,
            matchMinScore: config_1.config.matchMinScore,
            autoScan: { enabled: config_1.config.autoScanEnabled, intervalMinutes: config_1.config.autoScanIntervalMinutes, batchSize: config_1.config.autoScanBatchSize },
            outboundFetch: config_1.config.enableOutboundFetch,
            scheduler: await (0, scheduler_1.schedulerStatus)(),
            time: new Date().toISOString(),
        });
    });
    app.use("/api/auth/login", credentialLimiter);
    app.use("/api/auth/register", credentialLimiter);
    app.use("/api/auth/mfa", credentialLimiter);
    app.use("/api/auth/forgot-password", credentialLimiter);
    app.use("/api/auth/reset-password", credentialLimiter);
    app.use("/api/auth", authLimiter, auth_1.default);
    app.use("/api/public", files_1.publicRouter);
    app.get("/api/config", async (_req, res) => {
        res.json({ singleCompany: config_1.config.singleCompany, canBootstrap: await (0, company_1.canBootstrapCompany)() });
    });
    app.use("/api/plans", company_1.saasOnly, tenants_1.plansRouter);
    app.use("/api/files", files_1.default);
    app.use(http_1.csrfGuard);
    app.use("/api/invitations", tenants_1.invitationRouter);
    app.use("/api/tenants", tenants_1.default);
    app.use("/api/brands", brands_1.default);
    app.use("/api/assets", assets_1.default);
    app.use("/api/scans", scans_1.default);
    app.use("/api/matches", matches_1.default);
    app.use("/api/requests", requests_1.default);
    app.use("/api/reports", reports_1.default);
    app.use("/api/billing", company_1.saasOnly, billing_1.default);
    app.use("/api/notifications", notifications_1.default);
    app.use("/api/admin", company_1.saasOnly, admin_1.default);
    if (config_1.config.serveWeb && node_fs_1.default.existsSync(config_1.config.webDist)) {
        app.use(express_1.default.static(config_1.config.webDist, { index: false, maxAge: "1h" }));
        app.get("*", (req, res, next) => {
            if (req.path.startsWith("/api/"))
                return next();
            res.sendFile(node_path_1.default.join(config_1.config.webDist, "index.html"));
        });
    }
    app.use("/api", http_1.notFoundHandler);
    app.use(http_1.errorHandler);
    return app;
}
//# sourceMappingURL=app.js.map