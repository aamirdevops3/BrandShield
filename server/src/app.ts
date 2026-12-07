import "express-async-errors";
import express, { type Express } from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { csrfGuard, errorHandler, notFoundHandler, requestIdMiddleware } from "./middleware/http";
import authRoutes from "./routes/auth";
import tenantRoutes, { invitationRouter, plansRouter } from "./routes/tenants";
import brandRoutes from "./routes/brands";
import assetRoutes from "./routes/assets";
import scanRoutes from "./routes/scans";
import matchRoutes from "./routes/matches";
import requestRoutes from "./routes/requests";
import reportRoutes from "./routes/reports";
import billingRoutes from "./routes/billing";
import notificationRoutes from "./routes/notifications";
import adminRoutes from "./routes/admin";
import fileRoutes, { publicRouter } from "./routes/files";
import { pingDb } from "./db";
import { canBootstrapCompany, saasOnly } from "./services/company";
import { schedulerStatus } from "./services/scheduler";

export function createApp(): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(
    helmet({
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
      hsts: config.isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    }),
  );
  app.use(requestIdMiddleware);
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false, limit: "1mb" }));

  app.use((req, res, next) => {
    if (!req.path.startsWith("/api")) return next();
    const started = Date.now();
    const requestPath = req.originalUrl.split("?")[0];
    if (config.isTest) return next();
    res.on("finish", () => {
      // Structured access log without claimant content or query strings.
      console.log(
        JSON.stringify({
          level: "info",
          requestId: req.requestId,
          method: req.method,
          path: requestPath,
          status: res.statusCode,
          ms: Date.now() - started,
        }),
      );
    });
    next();
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    skip: () => config.isTest,
    message: { error: { code: "rate_limited", message: "Too many attempts. Wait a few minutes and try again." } },
  });

  const credentialLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    skip: () => config.isTest,
    message: { error: { code: "rate_limited", message: "Too many attempts. Wait a few minutes and try again." } },
  });

  app.get("/api/health", async (_req, res) => {
    res.json({
      ok: await pingDb(),
      version: "0.1.0",
      env: config.env,
      mockDiscovery: config.mockDiscovery,
      matchMinScore: config.matchMinScore,
      autoScan: { enabled: config.autoScanEnabled, intervalMinutes: config.autoScanIntervalMinutes, batchSize: config.autoScanBatchSize },
      outboundFetch: config.enableOutboundFetch,
      scheduler: await schedulerStatus(),
      time: new Date().toISOString(),
    });
  });

  app.use("/api/auth/login", credentialLimiter);
  app.use("/api/auth/register", credentialLimiter);
  app.use("/api/auth/mfa", credentialLimiter);
  app.use("/api/auth/forgot-password", credentialLimiter);
  app.use("/api/auth/reset-password", credentialLimiter);
  app.use("/api/auth", authLimiter, authRoutes);
  app.use("/api/public", publicRouter);
  app.get("/api/config", async (_req, res) => {
    res.json({ singleCompany: config.singleCompany, canBootstrap: await canBootstrapCompany() });
  });
  app.use("/api/plans", saasOnly, plansRouter);
  app.use("/api/files", fileRoutes);
  app.use(csrfGuard);
  app.use("/api/invitations", invitationRouter);
  app.use("/api/tenants", tenantRoutes);
  app.use("/api/brands", brandRoutes);
  app.use("/api/assets", assetRoutes);
  app.use("/api/scans", scanRoutes);
  app.use("/api/matches", matchRoutes);
  app.use("/api/requests", requestRoutes);
  app.use("/api/reports", reportRoutes);
  app.use("/api/billing", saasOnly, billingRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/admin", saasOnly, adminRoutes);

  if (config.serveWeb && fs.existsSync(config.webDist)) {
    app.use(express.static(config.webDist, { index: false, maxAge: "1h" }));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile(path.join(config.webDist, "index.html"));
    });
  }

  app.use("/api", notFoundHandler);
  app.use(errorHandler);
  return app;
}
