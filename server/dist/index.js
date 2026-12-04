"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = __importDefault(require("node:fs"));
const config_1 = require("./config");
const app_1 = require("./app");
const db_1 = require("./db");
const discovery_1 = require("./services/discovery");
const scheduler_1 = require("./services/scheduler");
const storage_1 = require("./services/storage");
const company_1 = require("./services/company");
function main() {
    node_fs_1.default.mkdirSync((0, storage_1.storageRoot)(), { recursive: true });
    (0, db_1.getDb)();
    (0, company_1.normalizeRolesForSingleCompany)();
    if ((0, company_1.bootstrapDefaultCompany)()) {
        console.log(JSON.stringify({ level: "info", message: `Created default company "${config_1.config.companyName}" and administrator "${config_1.config.adminUsername}".` }));
    }
    const recovered = (0, discovery_1.recoverInterruptedScans)();
    if (recovered > 0) {
        console.log(JSON.stringify({
            level: "warn",
            message: `Marked ${recovered} interrupted scan(s) as failed after startup.`,
        }));
    }
    const app = (0, app_1.createApp)();
    (0, scheduler_1.startScheduler)();
    app.listen(config_1.config.port, () => {
        console.log(JSON.stringify({
            level: "info",
            message: `BrandShield API listening on http://localhost:${config_1.config.port}`,
            env: config_1.config.env,
            mockDiscovery: config_1.config.mockDiscovery,
        }));
        if (!config_1.config.isProd) {
            console.log("Mock discovery is enabled. Every mock result is labelled MOCK in the UI and data.");
        }
    });
}
main();
//# sourceMappingURL=index.js.map