"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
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
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_sqlite_1 = require("node:sqlite");
const blob_1 = require("@vercel/blob");
const index_1 = require("./index");
const storage_1 = require("../services/storage");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : undefined;
};
const SKIP_TABLES = new Set(["schema_migrations", "sessions"]);
function tablesInDependencyOrder(source) {
    const tables = source.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
        .map((row) => row.name)
        .filter((name) => !SKIP_TABLES.has(name));
    const deps = new Map();
    for (const table of tables) {
        const refs = source.prepare(`PRAGMA foreign_key_list(${table})`).all()
            .map((row) => row.table)
            .filter((name) => name !== table && tables.includes(name));
        deps.set(table, new Set(refs));
    }
    const ordered = [];
    const remaining = new Set(tables);
    while (remaining.size > 0) {
        const ready = [...remaining].filter((table) => [...deps.get(table)].every((dep) => !remaining.has(dep)));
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
async function importDatabase(sqlitePath) {
    if (!node_fs_1.default.existsSync(sqlitePath))
        throw new Error(`SQLite file not found: ${sqlitePath}`);
    const source = new node_sqlite_1.DatabaseSync(sqlitePath, { readOnly: true });
    await (0, index_1.getDb)();
    const existing = (await (0, index_1.get)("SELECT COUNT(*) AS count FROM users"))?.count ?? 0;
    const tables = tablesInDependencyOrder(source);
    if (existing > 0) {
        if (!flag("replace")) {
            throw new Error(`The target database already has ${existing} user(s). Re-run with --replace to empty it first.`);
        }
        const targets = (await (0, index_1.all)("SELECT tablename FROM pg_tables WHERE schemaname = current_schema()"))
            .map((row) => row.tablename)
            .filter((name) => name !== "schema_migrations");
        await (0, index_1.run)(`TRUNCATE ${targets.map((name) => `"${name}"`).join(", ")} CASCADE`);
        console.log(`Emptied ${targets.length} tables in the target database.`);
    }
    await (0, index_1.tx)(async () => {
        for (const table of tables) {
            const rows = source.prepare(`SELECT * FROM ${table}`).all();
            if (rows.length === 0)
                continue;
            const columns = Object.keys(rows[0]);
            const perBatch = Math.max(1, Math.floor(30000 / columns.length));
            for (let i = 0; i < rows.length; i += perBatch) {
                const batch = rows.slice(i, i + perBatch);
                const placeholders = batch.map(() => `(${columns.map(() => "?").join(",")})`).join(",");
                const values = batch.flatMap((row) => columns.map((column) => row[column]));
                await (0, index_1.run)(`INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(",")}) VALUES ${placeholders} ON CONFLICT DO NOTHING`, ...values);
            }
            const copied = (await (0, index_1.get)(`SELECT COUNT(*) AS count FROM "${table}"`))?.count ?? 0;
            console.log(`${table.padEnd(24)} ${String(rows.length).padStart(6)} source rows -> ${copied} in target`);
        }
    });
    source.close();
}
function walk(dir, out = []) {
    for (const entry of node_fs_1.default.readdirSync(dir, { withFileTypes: true })) {
        const full = node_path_1.default.join(dir, entry.name);
        if (entry.isDirectory())
            walk(full, out);
        else if (entry.isFile())
            out.push(full);
    }
    return out;
}
async function importFilesToPostgres(storageDir) {
    await (0, index_1.getDb)();
    const root = node_path_1.default.resolve(storageDir);
    // Original asset images (assets/<id>/v1.webp) are left out to stay within the free database size; the app falls back to
    // the thumbnail stored next to them.
    const original = /\/assets\/[^/]+\/v\d+\.[a-z0-9]+$/i;
    const entries = walk(root)
        .map((file) => ({ file, key: node_path_1.default.relative(root, file).split(node_path_1.default.sep).join("/") }))
        .filter((entry) => !original.test(entry.key));
    console.log(`${entries.length} files to store in Postgres (originals skipped).`);
    let stored = 0;
    for (let i = 0; i < entries.length; i += 10) {
        const batch = entries.slice(i, i + 10);
        await (0, index_1.run)(`INSERT INTO stored_files (key, content, content_type, size_bytes, created_at) VALUES ${batch.map(() => "(?, ?, ?, ?, ?)").join(",")}
       ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, size_bytes = EXCLUDED.size_bytes`, ...batch.flatMap((entry) => {
            const data = node_fs_1.default.readFileSync(entry.file);
            return [entry.key, data, (0, storage_1.contentTypeForKey)(entry.key), data.length, new Date().toISOString()];
        }));
        stored += batch.length;
        if (stored % 200 === 0)
            console.log(`  ${stored}/${entries.length}`);
    }
    console.log(`Stored ${stored} files in Postgres.`);
}
async function importFiles(storageDir) {
    if (!process.env.BLOB_READ_WRITE_TOKEN)
        throw new Error("BLOB_READ_WRITE_TOKEN is not set.");
    const root = node_path_1.default.resolve(storageDir);
    const files = walk(root);
    const existing = new Set();
    let cursor;
    do {
        const page = await (0, blob_1.list)({ prefix: "tenants/", cursor, limit: 1000 });
        for (const blob of page.blobs)
            existing.add(blob.pathname);
        cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    const todo = files
        .map((file) => ({ file, key: node_path_1.default.relative(root, file).split(node_path_1.default.sep).join("/") }))
        .filter((entry) => !existing.has(entry.key));
    console.log(`${files.length} local files, ${existing.size} already in Blob, ${todo.length} to upload.`);
    let done = 0;
    let failed = 0;
    let next = 0;
    const worker = async () => {
        while (next < todo.length) {
            const { file, key } = todo[next];
            next += 1;
            try {
                await (0, blob_1.put)(key, node_fs_1.default.readFileSync(file), {
                    access: "private",
                    addRandomSuffix: false,
                    allowOverwrite: true,
                    contentType: (0, storage_1.contentTypeForKey)(key),
                });
                done += 1;
            }
            catch (error) {
                failed += 1;
                console.error(`FAILED ${key}: ${error instanceof Error ? error.message : error}`);
            }
            if ((done + failed) % 200 === 0)
                console.log(`  ${done + failed}/${todo.length}`);
        }
    };
    await Promise.all(Array.from({ length: 8 }, () => worker()));
    console.log(`Uploaded ${done}, failed ${failed}.`);
    if (failed > 0)
        process.exitCode = 1;
}
async function main() {
    if (!flag("db") && !flag("files")) {
        console.log("Nothing to do. Use --db (with --sqlite <file>) and/or --files (with --storage <dir>).");
        return;
    }
    if (flag("db"))
        await importDatabase(option("sqlite") ?? "./data/brandshield.db");
    if (flag("files")) {
        if (option("to") === "postgres")
            await importFilesToPostgres(option("storage") ?? "./storage");
        else
            await importFiles(option("storage") ?? "./storage");
    }
    await (0, index_1.closeDb)();
}
main().catch((error) => {
    console.error("Import failed:", error instanceof Error ? error.message : error);
    process.exit(1);
});
//# sourceMappingURL=importLocal.js.map