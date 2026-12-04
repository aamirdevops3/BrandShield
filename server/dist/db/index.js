"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDb = getDb;
exports.closeDb = closeDb;
exports.all = all;
exports.get = get;
exports.run = run;
exports.tx = tx;
exports.pingDb = pingDb;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_sqlite_1 = require("node:sqlite");
const config_1 = require("../config");
const migrations_1 = require("./migrations");
let instance = null;
function getDb() {
    if (instance)
        return instance;
    if (config_1.config.dbPath !== ":memory:") {
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(config_1.config.dbPath), { recursive: true });
    }
    const db = new node_sqlite_1.DatabaseSync(config_1.config.dbPath);
    if (config_1.config.dbPath !== ":memory:") {
        db.exec("PRAGMA journal_mode = WAL;");
    }
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    migrate(db);
    instance = db;
    return db;
}
function closeDb() {
    if (instance) {
        instance.close();
        instance = null;
    }
}
function migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`);
    const applied = new Set(db.prepare("SELECT version FROM schema_migrations").all().map((row) => row.version));
    for (const migration of migrations_1.migrations) {
        if (applied.has(migration.version))
            continue;
        db.exec("BEGIN IMMEDIATE;");
        try {
            db.exec(migration.sql);
            db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(migration.version, new Date().toISOString());
            db.exec("COMMIT;");
        }
        catch (error) {
            db.exec("ROLLBACK;");
            throw error;
        }
    }
}
function all(sql, ...params) {
    const stmt = getDb().prepare(sql);
    return stmt.all(...params);
}
function get(sql, ...params) {
    const stmt = getDb().prepare(sql);
    const row = stmt.get(...params);
    return row;
}
function run(sql, ...params) {
    const stmt = getDb().prepare(sql);
    const result = stmt.run(...params);
    return {
        changes: Number(result.changes),
        lastInsertRowid: Number(result.lastInsertRowid),
    };
}
function tx(fn) {
    const db = getDb();
    db.exec("BEGIN IMMEDIATE;");
    try {
        const result = fn();
        db.exec("COMMIT;");
        return result;
    }
    catch (error) {
        db.exec("ROLLBACK;");
        throw error;
    }
}
function pingDb() {
    try {
        getDb().prepare("SELECT 1 AS ok").get();
        return true;
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=index.js.map