"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.toPgPlaceholders = toPgPlaceholders;
exports.migrationSql = migrationSql;
exports.getDb = getDb;
exports.closeDb = closeDb;
exports.all = all;
exports.get = get;
exports.run = run;
exports.tx = tx;
exports.pingDb = pingDb;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_async_hooks_1 = require("node:async_hooks");
const pg_1 = __importDefault(require("pg"));
const pglite_1 = require("@electric-sql/pglite");
const config_1 = require("../config");
const migrations_1 = require("./migrations");
/* ------------------------------ SQL helpers ------------------------------ */
/** Converts `?` placeholders to `$n`, leaving quoted strings alone. */
function toPgPlaceholders(sql) {
    let out = "";
    let n = 0;
    let quote = null;
    for (let i = 0; i < sql.length; i += 1) {
        const ch = sql[i];
        if (quote) {
            out += ch;
            if (ch === quote) {
                if (sql[i + 1] === quote) {
                    out += sql[i + 1];
                    i += 1;
                }
                else {
                    quote = null;
                }
            }
        }
        else if (ch === "'" || ch === '"') {
            quote = ch;
            out += ch;
        }
        else if (ch === "?") {
            n += 1;
            out += `$${n}`;
        }
        else {
            out += ch;
        }
    }
    return out;
}
/** Appends ON CONFLICT DO NOTHING to every INSERT OR IGNORE statement (string-literal aware). */
function insertOrIgnore(sql) {
    const marker = "INSERT OR IGNORE INTO";
    let out = "";
    let i = 0;
    while (i < sql.length) {
        const at = sql.indexOf(marker, i);
        if (at === -1) {
            out += sql.slice(i);
            break;
        }
        out += sql.slice(i, at) + "INSERT INTO";
        let j = at + marker.length;
        let inString = false;
        for (; j < sql.length; j += 1) {
            const ch = sql[j];
            if (ch === "'")
                inString = !inString;
            else if (ch === ";" && !inString)
                break;
        }
        out += sql.slice(at + marker.length, j) + " ON CONFLICT DO NOTHING";
        i = j;
    }
    return out;
}
/** SQLite-era migration text -> Postgres. */
function migrationSql(sql) {
    return insertOrIgnore(sql)
        .replace(/datetime\('now'\)/g, "to_char(timezone('utc', now()), 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
        .replace(/ COLLATE NOCASE/g, "")
        .replace(/\bREAL\b/g, "DOUBLE PRECISION");
}
function rowCountOf(result) {
    return Number(result.rowCount ?? result.affectedRows ?? 0);
}
/* -------------------------------- drivers -------------------------------- */
function createPgDriver(connectionString) {
    // int8 (COUNT/SUM) and numeric come back as numbers, as they did with SQLite.
    pg_1.default.types.setTypeParser(20, (value) => Number(value));
    pg_1.default.types.setTypeParser(1700, (value) => Number(value));
    const local = /localhost|127\.0\.0\.1/.test(connectionString);
    const pool = new pg_1.default.Pool({
        connectionString,
        max: Number(process.env.DB_POOL_MAX ?? 5),
        ssl: local ? undefined : { rejectUnauthorized: false },
    });
    const wrap = (client) => ({
        async query(sql, params) {
            const result = await client.query(sql, params);
            return { rows: result.rows, rowCount: rowCountOf(result) };
        },
        async exec(sql) {
            await client.query(sql);
        },
    });
    const base = wrap(pool);
    return {
        ...base,
        async transaction(fn) {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                const result = await fn(wrap(client));
                await client.query("COMMIT");
                return result;
            }
            catch (error) {
                await client.query("ROLLBACK").catch(() => undefined);
                throw error;
            }
            finally {
                client.release();
            }
        },
        async close() {
            await pool.end();
        },
    };
}
function createPgliteDriver() {
    let dataDir;
    if (config_1.config.dbPath !== ":memory:") {
        dataDir = node_path_1.default.join(node_path_1.default.dirname(config_1.config.dbPath), "pglite");
        node_fs_1.default.mkdirSync(dataDir, { recursive: true });
    }
    const db = new pglite_1.PGlite(dataDir);
    const wrap = (target) => ({
        async query(sql, params) {
            const result = await target.query(sql, params);
            return { rows: result.rows, rowCount: rowCountOf(result) };
        },
        async exec(sql) {
            await target.exec(sql);
        },
    });
    return {
        ...wrap(db),
        async transaction(fn) {
            return db.transaction(async (tx) => fn(wrap(tx)));
        },
        async close() {
            await db.close();
        },
    };
}
/* ------------------------------ lifecycle ------------------------------- */
let driver = null;
let ready = null;
const txContext = new node_async_hooks_1.AsyncLocalStorage();
function createDriver() {
    const url = (process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? "").trim();
    return url && process.env.NODE_ENV !== "test" ? createPgDriver(url) : createPgliteDriver();
}
/** Opens the database and applies pending migrations once. Safe to call repeatedly. */
function getDb() {
    if (!ready) {
        driver = createDriver();
        ready = migrate(driver).catch((error) => {
            ready = null;
            driver = null;
            throw error;
        });
    }
    return ready;
}
async function closeDb() {
    if (driver) {
        const current = driver;
        driver = null;
        ready = null;
        await current.close();
    }
}
async function migrate(target) {
    await target.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`);
    for (const migration of migrations_1.migrations) {
        // One transaction per migration. The advisory lock stops two cold-starting instances applying it twice.
        await target.transaction(async (tx) => {
            await tx.query("SELECT pg_advisory_xact_lock(727301)", []);
            const done = await tx.query("SELECT 1 FROM schema_migrations WHERE version = $1", [migration.version]);
            if (done.rows.length > 0)
                return;
            await tx.exec(migrationSql(migration.sql));
            await tx.query("INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)", [
                migration.version,
                new Date().toISOString(),
            ]);
        });
    }
}
async function executor() {
    await getDb();
    return txContext.getStore() ?? driver;
}
/* --------------------------- typed query helpers -------------------------- */
async function all(sql, ...params) {
    const result = await (await executor()).query(toPgPlaceholders(sql), params);
    return result.rows;
}
async function get(sql, ...params) {
    const result = await (await executor()).query(toPgPlaceholders(sql), params);
    return result.rows[0];
}
async function run(sql, ...params) {
    const result = await (await executor()).query(toPgPlaceholders(sql), params);
    return { changes: result.rowCount };
}
/** Runs `fn` in a transaction; queries made inside it (including nested helper calls) share the connection. */
async function tx(fn) {
    await getDb();
    if (txContext.getStore())
        return fn(); // already inside a transaction: join it
    return driver.transaction((executorInTx) => txContext.run(executorInTx, fn));
}
async function pingDb() {
    try {
        await get("SELECT 1 AS ok");
        return true;
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=index.js.map