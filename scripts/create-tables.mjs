// Create the SolTrack tables in Turso (or the local SQLite fallback).
// Usage:
//   TURSO_DATABASE_URL=<redacted> TURSO_AUTH_TOKEN=<redacted> node scripts/create-tables.mjs
// With no Turso vars set it creates the table in the local .data/soltrack.db
// instead. Prints the resulting table schema as proof. Never print the
// credentials themselves.
import { createClient } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";

const url = process.env.TURSO_DATABASE_URL;
const token = process.env.TURSO_AUTH_TOKEN;

fs.mkdirSync(path.join(process.cwd(), ".data"), { recursive: true });
const client = url
  ? createClient({ url, authToken: token })
  : createClient({
      url: `file:${path.join(process.cwd(), ".data", "soltrack.db")}`,
    });

await client.execute(`CREATE TABLE IF NOT EXISTS scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_address TEXT NOT NULL,
  created_at TEXT NOT NULL,
  coingecko_token_json TEXT,
  coingecko_pools_json TEXT,
  solana_json TEXT,
  memo_json TEXT,
  fingerprint TEXT
)`);

const cols = await client.execute(`PRAGMA table_info(scans)`);
console.log(`Backend: ${url ? "Turso" : "local SQLite"}`);
console.log("Table 'scans' columns:");
for (const row of cols.rows) {
  console.log(`  - ${row.name} (${row.type})`);
}
const count = await client.execute(`SELECT COUNT(*) AS n FROM scans`);
console.log(`Existing rows: ${count.rows[0].n}`);
