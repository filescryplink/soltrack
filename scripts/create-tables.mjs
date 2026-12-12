// Create the SolTrack tables in Turso (or the local SQLite fallback).
// Usage:
//   TURSO_DATABASE_URL=<redacted> TURSO_AUTH_TOKEN=<redacted> node scripts/create-tables.mjs
// With no Turso vars set it creates the table in the local .data/soltrack.db
// instead. Prints the resulting table schema as proof. Never print the
// credentials themselves.
//
// Schema mirrors initDb() in lib/store.ts, including the plaintext
// symbol/name/verdict summary columns used by the history sidebar (the four
// payload columns may hold AES-256-GCM ciphertext when DATA_ENCRYPTION_KEY
// is set — see lib/crypto.ts).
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
  fingerprint TEXT,
  symbol TEXT,
  name TEXT,
  verdict TEXT
)`);

// Migrations for databases created before these columns existed.
const before = await client.execute(`PRAGMA table_info(scans)`);
const existing = new Set(before.rows.map((r) => r.name));
for (const column of ["fingerprint", "symbol", "name", "verdict"]) {
  if (!existing.has(column)) {
    await client.execute(`ALTER TABLE scans ADD COLUMN ${column} TEXT`);
  }
}

// History sidebar + recent-scan cache lookups.
await client.execute(
  `CREATE INDEX IF NOT EXISTS idx_scans_token_id ON scans (token_address, id DESC)`,
);

// One-time backfill of the plaintext summary columns from legacy plaintext
// payloads (encrypted rows carry their summary columns from save time).
await client.execute(`UPDATE scans SET
    symbol = COALESCE(symbol, CASE
      WHEN coingecko_token_json NOT LIKE 'enc:v1:%'
      THEN json_extract(coingecko_token_json, '$.data.attributes.symbol')
    END),
    name = COALESCE(name, CASE
      WHEN coingecko_token_json NOT LIKE 'enc:v1:%'
      THEN json_extract(coingecko_token_json, '$.data.attributes.name')
    END),
    verdict = COALESCE(verdict, CASE
      WHEN memo_json NOT LIKE 'enc:v1:%'
      THEN json_extract(memo_json, '$.verdict')
    END)
  WHERE (symbol IS NULL AND coingecko_token_json NOT LIKE 'enc:v1:%')
     OR (name IS NULL AND coingecko_token_json NOT LIKE 'enc:v1:%')
     OR (verdict IS NULL AND memo_json NOT LIKE 'enc:v1:%')`);

const cols = await client.execute(`PRAGMA table_info(scans)`);
console.log(`Backend: ${url ? "Turso" : "local SQLite"}`);
console.log("Table 'scans' columns:");
for (const row of cols.rows) {
  console.log(`  - ${row.name} (${row.type})`);
}
const count = await client.execute(`SELECT COUNT(*) AS n FROM scans`);
console.log(`Existing rows: ${count.rows[0].n}`);
