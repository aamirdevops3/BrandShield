import fs from "node:fs";
import { config } from "./config";
import { createApp } from "./app";
import { getDb } from "./db";
import { recoverInterruptedScans } from "./services/discovery";
import { startScheduler } from "./services/scheduler";
import { storageRoot } from "./services/storage";
import { bootstrapDefaultCompany, normalizeRolesForSingleCompany } from "./services/company";

function main(): void {
  fs.mkdirSync(storageRoot(), { recursive: true });
  getDb();
  normalizeRolesForSingleCompany();
  if (bootstrapDefaultCompany()) {
    console.log(JSON.stringify({ level: "info", message: `Created default company "${config.companyName}" and administrator "${config.adminUsername}".` }));
  }
  const recovered = recoverInterruptedScans();
  if (recovered > 0) {
    console.log(
      JSON.stringify({
        level: "warn",
        message: `Marked ${recovered} interrupted scan(s) as failed after startup.`,
      }),
    );
  }
  const app = createApp();
  startScheduler();
  app.listen(config.port, () => {
    console.log(
      JSON.stringify({
        level: "info",
        message: `BrandShield API listening on http://localhost:${config.port}`,
        env: config.env,
        mockDiscovery: config.mockDiscovery,
      }),
    );
    if (!config.isProd) {
      console.log("Mock discovery is enabled. Every mock result is labelled MOCK in the UI and data.");
    }
  });
}

main();
