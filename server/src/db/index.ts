import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { PGlite } from "@electric-sql/pglite";
import { config } from "../config";
import { migrations } from "./migrations";

/*
 * Database layer.
 *  - Production: Postgres through `pg` (DATABASE_URL / POSTGRES_URL, e.g. Neon on Vercel).
 *  - Local development and tests: PGlite (real Postgres compiled to WASM), in memory when DB_PATH is ":memory:".
 * SQL is written once, in Postgres dialect, with `?` placeholders that are converted to $1, $2, ...
 */

type Param = string | number | null | bigint | boolean | Uint8Array;

interface QueryResult {
  rows: Record<string, unknown>[];
  rowCount: number;
}

interface Executor {
  query(sql: string, params: unknown[]): Promise<QueryResult>;
  exec(sql: string): Promise<void>;
}

interface Driver extends Executor {
  transaction<T>(fn: (executor: Executor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/* ------------------------------ SQL helpers ------------------------------ */

/** Converts `?` placeholders to `$n`, leaving quoted strings alone. */
export function toPgPlaceholders(sql: string): string {
  let out = "";
  let n = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (sql[i + 1] === quote) {
          out += sql[i + 1];
          i += 1;
        } else {
          quote = null;
        }
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (ch === "?") {
      n += 1;
      out += `$${n}`;
    } else {
      out += ch;
    }
  }
  return out;
}

/** Appends ON CONFLICT DO NOTHING to every INSERT OR IGNORE statement (string-literal aware). */
function insertOrIgnore(sql: string): string {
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
      if (ch === "'") inString = !inString;
      else if (ch === ";" && !inString) break;
    }
    out += sql.slice(at + marker.length, j) + " ON CONFLICT DO NOTHING";
    i = j;
  }
  return out;
}

/** SQLite-era migration text -> Postgres. */
export function migrationSql(sql: string): string {
  return insertOrIgnore(sql)
    .replace(/datetime\('now'\)/g, "to_char(timezone('utc', now()), 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
    .replace(/ COLLATE NOCASE/g, "")
    .replace(/\bREAL\b/g, "DOUBLE PRECISION");
}

function rowCountOf(result: { rowCount?: number | null; affectedRows?: number }): number {
  return Number(result.rowCount ?? result.affectedRows ?? 0);
}

/* -------------------------------- drivers -------------------------------- */

function createPgDriver(connectionString: string): Driver {
  // int8 (COUNT/SUM) and numeric come back as numbers, as they did with SQLite.
  pg.types.setTypeParser(20, (value) => Number(value));
  pg.types.setTypeParser(1700, (value) => Number(value));
  const local = /localhost|127\.0\.0\.1/.test(connectionString);
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX ?? 5),
    ssl: local ? undefined : { rejectUnauthorized: false },
  });
  const wrap = (client: pg.Pool | pg.PoolClient): Executor => ({
    async query(sql, params) {
      const result = await client.query(sql, params as unknown[]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: rowCountOf(result) };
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
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

function createPgliteDriver(): Driver {
  let dataDir: string | undefined;
  if (config.dbPath !== ":memory:") {
    dataDir = path.join(path.dirname(config.dbPath), "pglite");
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const db = new PGlite(dataDir);
  type Queryable = Pick<PGlite, "query" | "exec">;
  const wrap = (target: Queryable): Executor => ({
    async query(sql, params) {
      const result = await target.query(sql, params as unknown[]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: rowCountOf(result) };
    },
    async exec(sql) {
      await target.exec(sql);
    },
  });
  return {
    ...wrap(db),
    async transaction(fn) {
      return db.transaction(async (tx) => fn(wrap(tx as unknown as Queryable)));
    },
    async close() {
      await db.close();
    },
  };
}

/* ------------------------------ lifecycle ------------------------------- */

let driver: Driver | null = null;
let ready: Promise<void> | null = null;
const txContext = new AsyncLocalStorage<Executor>();

function createDriver(): Driver {
  const url = (process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? "").trim();
  return url && process.env.NODE_ENV !== "test" ? createPgDriver(url) : createPgliteDriver();
}

/** Opens the database and applies pending migrations once. Safe to call repeatedly. */
export function getDb(): Promise<void> {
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

export async function closeDb(): Promise<void> {
  if (driver) {
    const current = driver;
    driver = null;
    ready = null;
    await current.close();
  }
}

async function migrate(target: Driver): Promise<void> {
  await target.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`);
  for (const migration of migrations) {
    // One transaction per migration. The advisory lock stops two cold-starting instances applying it twice.
    await target.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(727301)", []);
      const done = await tx.query("SELECT 1 FROM schema_migrations WHERE version = $1", [migration.version]);
      if (done.rows.length > 0) return;
      await tx.exec(migrationSql(migration.sql));
      await tx.query("INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)", [
        migration.version,
        new Date().toISOString(),
      ]);
    });
  }
}

async function executor(): Promise<Executor> {
  await getDb();
  return txContext.getStore() ?? driver!;
}

/* --------------------------- typed query helpers -------------------------- */

export async function all<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T[]> {
  const result = await (await executor()).query(toPgPlaceholders(sql), params);
  return result.rows as T[];
}

export async function get<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T | undefined> {
  const result = await (await executor()).query(toPgPlaceholders(sql), params);
  return result.rows[0] as T | undefined;
}

export async function run(sql: string, ...params: Param[]): Promise<{ changes: number }> {
  const result = await (await executor()).query(toPgPlaceholders(sql), params);
  return { changes: result.rowCount };
}

/** Runs `fn` in a transaction; queries made inside it (including nested helper calls) share the connection. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  await getDb();
  if (txContext.getStore()) return fn(); // already inside a transaction: join it
  return driver!.transaction((executorInTx) => txContext.run(executorInTx, fn));
}

export async function pingDb(): Promise<boolean> {
  try {
    await get("SELECT 1 AS ok");
    return true;
  } catch {
    return false;
  }
}
