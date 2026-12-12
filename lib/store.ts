// Raw-scan storage. Claudef's rule for this project: store the raw API
// responses FIRST, then compose the memo from the stored data — never compute
// derived numbers inside the prompt / memo step.
//
// Backend is Turso when TURSO_DATABASE_URL is set, otherwise a local SQLite
// file (via @libsql/client `file:` URLs), so judges can run the app with
// zero extra setup.
import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";

let client: Client | null = null;

export function getDb(): Client {
  if (client) return client;
  if (process.env.TURSO_DATABASE_URL) {
    client = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  } else {
    // On Vercel the filesystem is read-only except /tmp.
    const filePath = process.env.VERCEL
      ? "/tmp/soltrack.db"
      : path.join(process.cwd(), ".data", "soltrack.db");
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    client = createClient({ url: `file:${filePath}` });
  }
  return client;
}

// Memoized so warm serverless instances do not re-run DDL/PRAGMA roundtrips
// on every request (Vercel CPU + Turso request savings).
let initPromise: Promise<void> | null = null;

export function initDb(): Promise<void> {
  if (!initPromise) {
    initPromise = doInitDb().catch((e) => {
      initPromise = null; // allow retry on next request after a failure
      throw e;
    });
  }
  return initPromise;
}

async function doInitDb(): Promise<void> {
  const db = getDb();
  await db.execute(`CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_address TEXT NOT NULL,
    created_at TEXT NOT NULL,
    coingecko_token_json TEXT,
    coingecko_pools_json TEXT,
    solana_json TEXT,
    memo_json TEXT,
    fingerprint TEXT
  )`);
  // Migration for databases created before the fingerprint column existed.
  const cols = await db.execute(`PRAGMA table_info(scans)`);
  const hasFingerprint = cols.rows.some(
    (r) => (r as unknown as { name?: string }).name === "fingerprint",
  );
  if (!hasFingerprint) {
    await db.execute(`ALTER TABLE scans ADD COLUMN fingerprint TEXT`);
  }
  // History sidebar + recent-scan cache lookups.
  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_scans_token_id ON scans (token_address, id DESC)`,
  );
}

export async function saveScan(input: {
  tokenAddress: string;
  coingeckoTokenJson: string;
  coingeckoPoolsJson: string;
  solanaJson: string;
  fingerprint: string | null;
}): Promise<number> {
  const db = getDb();
  const res = await db.execute({
    sql: `INSERT INTO scans (token_address, created_at, coingecko_token_json, coingecko_pools_json, solana_json, fingerprint)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [
      input.tokenAddress,
      new Date().toISOString(),
      input.coingeckoTokenJson,
      input.coingeckoPoolsJson,
      input.solanaJson,
      input.fingerprint,
    ],
  });
  return Number(res.lastInsertRowid);
}

export interface StoredScan {
  id: number;
  token_address: string;
  created_at: string;
  coingecko_token_json: string | null;
  coingecko_pools_json: string | null;
  solana_json: string | null;
  memo_json: string | null;
  fingerprint: string | null;
}

export async function getScan(id: number): Promise<StoredScan | null> {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT id, token_address, created_at, coingecko_token_json, coingecko_pools_json, solana_json, memo_json, fingerprint
          FROM scans WHERE id = ?`,
    args: [id],
  });
  const row = res.rows[0];
  if (!row) return null;
  return row as unknown as StoredScan;
}

export async function saveScanMemo(id: number, memoJson: string): Promise<void> {
  const db = getDb();
  await db.execute({
    sql: `UPDATE scans SET memo_json = ? WHERE id = ?`,
    args: [memoJson, id],
  });
}

export interface ScanSummary {
  id: number;
  token_address: string;
  created_at: string;
  symbol: string | null;
  name: string | null;
  verdict: string | null;
}

/**
 * History sidebar list. Summary fields are extracted in SQL with
 * json_extract so the large raw JSON columns never leave the database.
 */
export async function listRecentScans(limit = 50): Promise<ScanSummary[]> {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT id, token_address, created_at,
            json_extract(coingecko_token_json, '$.data.attributes.symbol') AS symbol,
            json_extract(coingecko_token_json, '$.data.attributes.name') AS name,
            json_extract(memo_json, '$.verdict') AS verdict
          FROM scans
          WHERE memo_json IS NOT NULL
          ORDER BY id DESC
          LIMIT ?`,
    args: [limit],
  });
  return res.rows as unknown as ScanSummary[];
}

/** Latest completed scan for a token (for the recent-scan cache), or null. */
export async function getLatestScanForToken(
  tokenAddress: string,
): Promise<StoredScan | null> {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT id, token_address, created_at, coingecko_token_json, coingecko_pools_json, solana_json, memo_json, fingerprint
          FROM scans
          WHERE token_address = ? AND memo_json IS NOT NULL
          ORDER BY id DESC
          LIMIT 1`,
    args: [tokenAddress],
  });
  const row = res.rows[0];
  return row ? (row as unknown as StoredScan) : null;
}
