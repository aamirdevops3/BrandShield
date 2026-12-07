import fs from "node:fs";
import type { Express } from "express";
import { createApp } from "./app";
import { getDb } from "./db";
import { storageRoot } from "./services/storage";
import { bootstrapDefaultCompany, normalizeRolesForSingleCompany } from "./services/company";

// Vercel serverless entry. The Express app is created once per warm instance.
// There is no long-running process here, so the scheduler is intentionally not started.
let appPromise: Promise<Express> | null = null;

function init(): Promise<Express> {
  if (!appPromise) {
    appPromise = (async () => {
      if (!process.env.BLOB_READ_WRITE_TOKEN) fs.mkdirSync(storageRoot(), { recursive: true });
      await getDb();
      await normalizeRolesForSingleCompany();
      try {
        await bootstrapDefaultCompany();
      } catch (error) {
        // Two instances can cold-start together and both try to create the default company; the loser just continues.
        if ((error as { code?: string }).code !== "23505") throw error;
      }
      return createApp();
    })().catch((error) => {
      appPromise = null; // let the next request retry a failed cold start
      throw error;
    });
  }
  return appPromise;
}

export default async function handler(req: unknown, res: unknown): Promise<void> {
  const app = await init();
  (app as unknown as (req: unknown, res: unknown) => void)(req, res);
}
