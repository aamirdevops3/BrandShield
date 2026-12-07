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
let app = null;
function init() {
    if (app)
        return app;
    node_fs_1.default.mkdirSync((0, storage_1.storageRoot)(), { recursive: true });
    (0, db_1.getDb)();
    (0, company_1.normalizeRolesForSingleCompany)();
    (0, company_1.bootstrapDefaultCompany)();
    app = (0, app_1.createApp)();
    return app;
}
function handler(req, res) {
    init()(req, res);
}
//# sourceMappingURL=vercel.js.map