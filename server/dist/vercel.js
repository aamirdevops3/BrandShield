"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = handler;
const node_fs_1 = __importDefault(require("node:fs"));
const app_1 = require("./app");
const db_1 = require("./db");
const storage_1 = require("./services/storage");
const company_1 = require("./services/company");
// Vercel serverless entry. The Express app is created once per warm instance.
// There is no long-running process here, so the scheduler is intentionally not started.
let appPromise = null;
function init() {
    if (!appPromise) {
        appPromise = (async () => {
            if (!process.env.BLOB_READ_WRITE_TOKEN)
                node_fs_1.default.mkdirSync((0, storage_1.storageRoot)(), { recursive: true });
            await (0, db_1.getDb)();
            await (0, company_1.normalizeRolesForSingleCompany)();
            try {
                await (0, company_1.bootstrapDefaultCompany)();
            }
            catch (error) {
                // Two instances can cold-start together and both try to create the default company; the loser just continues.
                if (error.code !== "23505")
                    throw error;
            }
            return (0, app_1.createApp)();
        })().catch((error) => {
            appPromise = null; // let the next request retry a failed cold start
            throw error;
        });
    }
    return appPromise;
}
async function handler(req, res) {
    const app = await init();
    app(req, res);
}
//# sourceMappingURL=vercel.js.map