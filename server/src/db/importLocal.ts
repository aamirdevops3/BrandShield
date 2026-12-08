/*
 * One-off import of a local SQLite database and storage folder into the configured Postgres database and Blob store.
 *
 *   tsx src/db/importLocal.ts --sqlite ./data/brandshield.db --db [--replace]
 *   tsx src/db/importLocal.ts --storage ./storage --files
 *
 * --db      copies every table (except sessions) into the database selected by DATABASE_URL (or local PGlite).
 *           Refuses to run when the target already has users unless --replace is given, which empties it first.
 * --files   uploads every file under --storage to the private Blob store (BLOB_READ_WRITE_TOKEN), skipping any
 *           object that is already there, so it can be re-run after an interruption.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { put, list } from "@vercel/blob";
import { all, get, run, tx, getDb, closeDb } from "./index";
import { contentTypeForKey } from "../services/storage";

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(`--${name}`);
const option = (name: string): string | undefined => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

const SKIP_TABLES = new Set(["schema_migrations", "sessions"]);

function tablesInDependencyOrder(source: DatabaseSync): string[] {
  const tables = (source.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
    .map((row) => row.name)
    .filter((name) => !SKIP_TABLES.has(name));
  const deps = new Map<string, Set<string>>();
  for (const table of tables) {
    const refs = (source.prepare(`PRAGMA foreign_key_list(${table})`).all() as { table: string }[])
      .map((row) => row.table)
      .filter((name) => name !== table && tables.includes(name));
    deps.set(table, new Set(refs));
  }
  const ordered: string[] = [];
  const remaining = new Set(tables);
  while (remaining.size > 0) {
    const ready = [...remaining].filter((table) => [...deps.get(table)!].every((dep) => !remaining.has(dep)));
    if (ready.length === 0) {
      ordered.push(...remaining); // cycle: insert the rest in name order
      break;
    }
    for (const table of ready.sort()) {
      ordered.push(table);
      remaining.delete(table);
    }
  }
  return ordered;
}

async function importDatabase(sqlitePath: string): Promise<void> {
  if (!fs.existsSync(sqlitePath)) throw new Error(`SQLite file not found: ${sqlitePath}`);
  const source = new DatabaseSync(sqlitePath, { readOnly: true });
  await getDb();
  const existing = (await get<{ count: number }>("SELECT COUNT(*) AS count FROM users"))?.count ?? 0;
  const tables = tablesInDependencyOrder(source);
  if (existing > 0) {
    if (!flag("replace")) {
      throw new Error(`The target database already has ${existing} user(s). Re-run with --replace to empty it first.`);
    }
    const targets = (await all<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = current_schema()"))
      .map((row) => row.tablename)
      .filter((name) => name !== "schema_migrations");
    await run(`TRUNCATE ${targets.map((name) => `"${name}"`).join(", ")} CASCADE`);
    console.log(`Emptied ${targets.length} tables in the target database.`);
  }
  await tx(async () => {
    for (const table of tables) {
      const rows = source.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
      if (rows.length === 0) continue;
      const columns = Object.keys(rows[0]);
      const perBatch = Math.max(1, Math.floor(30000 / columns.length));
      for (let i = 0; i < rows.length; i += perBatch) {
        const batch = rows.slice(i, i + perBatch);
        const placeholders = batch.map(() => `(${columns.map(() => "?").join(",")})`).join(",");
        const values = batch.flatMap((row) => columns.map((column) => row[column] as string | number | null));
        await run(
          `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(",")}) VALUES ${placeholders} ON CONFLICT DO NOTHING`,
          ...values,
        );
      }
      const copied = (await get<{ count: number }>(`SELECT COUNT(*) AS count FROM "${table}"`))?.count ?? 0;
      console.log(`${table.padEnd(24)} ${String(rows.length).padStart(6)} source rows -> ${copied} in target`);
    }
  });
  source.close();
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function importFilesToPostgres(storageDir: string): Promise<void> {
  await getDb();
  const root = path.resolve(storageDir);
  // Original asset images (assets/<id>/v1.webp) are left out to stay within the free database size; the app falls back to
  // the thumbnail stored next to them.
  const original = /\/assets\/[^/]+\/v\d+\.[a-z0-9]+$/i;
  const entries = walk(root)
    .map((file) => ({ file, key: path.relative(root, file).split(path.sep).join("/") }))
    .filter((entry) => !original.test(entry.key));
  console.log(`${entries.length} files to store in Postgres (originals skipped).`);
  let stored = 0;
  for (let i = 0; i < entries.length; i += 10) {
    const batch = entries.slice(i, i + 10);
    await run(
      `INSERT INTO stored_files (key, content, content_type, size_bytes, created_at) VALUES ${batch.map(() => "(?, ?, ?, ?, ?)").join(",")}
       ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, size_bytes = EXCLUDED.size_bytes`,
      ...batch.flatMap((entry) => {
        const data = fs.readFileSync(entry.file);
        return [entry.key, data, contentTypeForKey(entry.key), data.length, new Date().toISOString()];
      }),
    );
    stored += batch.length;
    if (stored % 200 === 0) console.log(`  ${stored}/${entries.length}`);
  }
  console.log(`Stored ${stored} files in Postgres.`);
}

async function importFiles(storageDir: string): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("BLOB_READ_WRITE_TOKEN is not set.");
  const root = path.resolve(storageDir);
  const files = walk(root);
  const existing = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: "tenants/", cursor, limit: 1000 });
    for (const blob of page.blobs) existing.add(blob.pathname);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  const todo = files
    .map((file) => ({ file, key: path.relative(root, file).split(path.sep).join("/") }))
    .filter((entry) => !existing.has(entry.key));
  console.log(`${files.length} local files, ${existing.size} already in Blob, ${todo.length} to upload.`);
  let done = 0;
  let failed = 0;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < todo.length) {
      const { file, key } = todo[next];
      next += 1;
      try {
        await put(key, fs.readFileSync(file), {
          access: "private",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: contentTypeForKey(key),
        });
        done += 1;
      } catch (error) {
        failed += 1;
        console.error(`FAILED ${key}: ${error instanceof Error ? error.message : error}`);
      }
      if ((done + failed) % 200 === 0) console.log(`  ${done + failed}/${todo.length}`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, () => worker()));
  console.log(`Uploaded ${done}, failed ${failed}.`);
  if (failed > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  if (!flag("db") && !flag("files")) {
    console.log("Nothing to do. Use --db (with --sqlite <file>) and/or --files (with --storage <dir>).");
    return;
  }
  if (flag("db")) await importDatabase(option("sqlite") ?? "./data/brandshield.db");
  if (flag("files")) {
    if (option("to") === "postgres") await importFilesToPostgres(option("storage") ?? "./storage");
    else await importFiles(option("storage") ?? "./storage");
  }
  await closeDb();
}

main().catch((error) => {
  console.error("Import failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
