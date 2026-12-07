import fs from "node:fs";
import type { Express } from "express";
import { createApp } from "./app";
import { getDb } from "./db";
import { storageRoot } from "./services/storage";
import { bootstrapDefaultCompany, normalizeRolesForSingleCompany } from "./services/company";

// Vercel serverless entry. The Express app is created once per warm instance.
// There is no long-running process here, so the scheduler is intentionally not started.
let app: Express | null = null;

function init(): Express {
  if (app) return app;
  fs.mkdirSync(storageRoot(), { recursive: true });
  getDb();
  normalizeRolesForSingleCompany();
  bootstrapDefaultCompany();
  app = createApp();
  return app;
}

export default function handler(req: unknown, res: unknown): void {
  (init() as unknown as (req: unknown, res: unknown) => void)(req, res);
}
