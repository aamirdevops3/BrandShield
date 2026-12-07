import fs from "node:fs";
import { config } from "./config";
import { createApp } from "./app";
import { getDb } from "./db";
import { recoverInterruptedScans } from "./services/discovery";
import { startScheduler } from "./services/scheduler";
import { storageRoot } from "./services/storage";
import { bootstrapDefaultCompany, normalizeRolesForSingleCompany } from "./services/company";

async function main(): Promise<void> {
  fs.mkdirSync(storageRoot(), { recursive: true });
  await getDb();
  await normalizeRolesForSingleCompany();
  if (await bootstrapDefaultCompany()) {
    console.log(JSON.stringify({ level: "info", message: `Created default company "${config.companyName}" and administrator "${config.adminUsername}".` }));
  }
  const recovered = await recoverInterruptedScans();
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

main().catch((error) => {
  console.error("Startup failed:", error);
  process.exit(1);
});
