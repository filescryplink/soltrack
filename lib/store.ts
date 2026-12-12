// Raw-scan storage. Claudef's rule for this project: store the raw API
// responses FIRST, then compose the memo from the stored data — never compute
// derived numbers inside the prompt / memo step.
//
// Backend is Turso when TURSO_DATABASE_URL is set, otherwise a local SQLite
// file (via @libsql/client `file:` URLs), so judges can run the app with
// zero extra setup.
//
// Encryption at rest: when DATA_ENCRYPTION_KEY is set, the four payload
// columns (CoinGecko token/pools JSON, Solana JSON, memo JSON) are stored
// AES-256-GCM encrypted (see lib/crypto.ts) and decrypted transparently on
// read. Legacy plaintext rows stay readable. The symbol/name/verdict
// summary columns stay plaintext by design — they are public token facts,
// and the history sidebar reads them without touching the payloads.
//
// Private scans: a scan saved with is_private = 1 is excluded from the
// public history list and never serves as the recent-scan cache for other
// visitors. It is protected by a user-chosen password (only a scrypt hash
// is stored, see lib/password.ts): viewing or verifying it requires that
// password, so the audit fingerprint stays checkable by whoever ran it.
import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";
import { decryptPayload, encryptPayload } from "./crypto";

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
    fingerprint TEXT,
    symbol TEXT,
    name TEXT,
    verdict TEXT,
    is_private INTEGER NOT NULL DEFAULT 0,
    password_hash TEXT,
    password_tag TEXT
  )`);
  // Migrations for databases created before these columns existed.
  const cols = await db.execute(`PRAGMA table_info(scans)`);
  const existing = new Set(
    cols.rows.map((r) => (r as unknown as { name?: string }).name),
  );
  for (const column of ["fingerprint", "symbol", "name", "verdict"]) {
    if (!existing.has(column)) {
      await db.execute(`ALTER TABLE scans ADD COLUMN ${column} TEXT`);
    }
  }
  if (!existing.has("is_private")) {
    await db.execute(
      `ALTER TABLE scans ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0`,
    );
  }
  if (!existing.has("password_hash")) {
    await db.execute(`ALTER TABLE scans ADD COLUMN password_hash TEXT`);
  }
  if (!existing.has("password_tag")) {
    await db.execute(`ALTER TABLE scans ADD COLUMN password_tag TEXT`);
  }
  // History sidebar + recent-scan cache lookups.
  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_scans_token_id ON scans (token_address, id DESC)`,
  );
  // One-time backfill of the plaintext summary columns for rows saved before
  // they existed. Only plaintext payloads can be read this way — encrypted
  // rows (enc:v1: prefix) always carry their summary columns from save time.
  await db.execute(`UPDATE scans SET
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
}

export async function saveScan(input: {
  tokenAddress: string;
  coingeckoTokenJson: string;
  coingeckoPoolsJson: string;
  solanaJson: string;
  fingerprint: string | null;
  symbol: string | null;
  name: string | null;
  isPrivate?: boolean;
  /** scrypt hash of the private-scan password (never the password). */
  passwordHash?: string | null;
  /** Lookup tag grouping private scans by password (see lib/password.ts). */
  passwordTag?: string | null;
}): Promise<number> {
  const db = getDb();
  const res = await db.execute({
    sql: `INSERT INTO scans (token_address, created_at, coingecko_token_json, coingecko_pools_json, solana_json, fingerprint, symbol, name, is_private, password_hash, password_tag)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      input.tokenAddress,
      new Date().toISOString(),
      encryptPayload(input.coingeckoTokenJson),
      encryptPayload(input.coingeckoPoolsJson),
      encryptPayload(input.solanaJson),
      input.fingerprint,
      input.symbol,
      input.name,
      input.isPrivate ? 1 : 0,
      input.passwordHash ?? null,
      input.passwordTag ?? null,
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
  symbol: string | null;
  name: string | null;
  verdict: string | null;
  is_private: number;
  password_hash: string | null;
}

const SCAN_COLUMNS =
  "id, token_address, created_at, coingecko_token_json, coingecko_pools_json, solana_json, memo_json, fingerprint, symbol, name, verdict, is_private, password_hash";

/** Decrypt the payload columns of a stored row in place. */
function decryptRow(row: StoredScan): StoredScan {
  row.coingecko_token_json = decryptPayload(row.coingecko_token_json);
  row.coingecko_pools_json = decryptPayload(row.coingecko_pools_json);
  row.solana_json = decryptPayload(row.solana_json);
  row.memo_json = decryptPayload(row.memo_json);
  return row;
}

export async function getScan(id: number): Promise<StoredScan | null> {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT ${SCAN_COLUMNS}
          FROM scans WHERE id = ?`,
    args: [id],
  });
  const row = res.rows[0];
  if (!row) return null;
  return decryptRow(row as unknown as StoredScan);
}

export async function saveScanMemo(
  id: number,
  memoJson: string,
  verdict: string | null,
): Promise<void> {
  const db = getDb();
  await db.execute({
    sql: `UPDATE scans SET memo_json = ?, verdict = ? WHERE id = ?`,
    args: [encryptPayload(memoJson), verdict, id],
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
 * History sidebar list. Reads only the plaintext summary columns, so the
 * large (possibly encrypted) payload columns never leave the database.
 * Private scans are excluded — they never appear in the public history.
 * One entry per token: only the latest check of each token is listed,
 * re-scanning a token replaces its entry instead of adding a duplicate.
 */
export async function listRecentScans(
  limit = 50,
  beforeId?: number,
): Promise<ScanSummary[]> {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT id, token_address, created_at, symbol, name, verdict
          FROM scans
          WHERE id IN (
            SELECT MAX(id) FROM scans
            WHERE memo_json IS NOT NULL AND is_private = 0
            GROUP BY token_address
          )
          AND (? IS NULL OR id < ?)
          ORDER BY id DESC
          LIMIT ?`,
    args: [beforeId ?? null, beforeId ?? null, limit],
  });
  return res.rows as unknown as ScanSummary[];
}

/**
 * Latest completed public scan for a token (for the recent-scan cache),
 * or null. Private scans never serve as cache for other visitors.
 */
export async function getLatestScanForToken(
  tokenAddress: string,
): Promise<StoredScan | null> {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT ${SCAN_COLUMNS}
          FROM scans
          WHERE token_address = ? AND memo_json IS NOT NULL AND is_private = 0
          ORDER BY id DESC
          LIMIT 1`,
    args: [tokenAddress],
  });
  const row = res.rows[0];
  return row ? decryptRow(row as unknown as StoredScan) : null;
}

/**
 * Private history for one password: summary list of the private scans
 * whose lookup tag matches (see lib/password.ts). Entering the password
 * is enough — no scan ID needed. Summary columns only, like the public
 * history; opening a scan still requires the password check. One entry
 * per token: only the latest check of each token is listed.
 */
export async function listPrivateScansByTag(
  tag: string,
  limit = 50,
  beforeId?: number,
): Promise<ScanSummary[]> {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT id, token_address, created_at, symbol, name, verdict
          FROM scans
          WHERE id IN (
            SELECT MAX(id) FROM scans
            WHERE memo_json IS NOT NULL AND is_private = 1 AND password_tag = ?
            GROUP BY token_address
          )
          AND (? IS NULL OR id < ?)
          ORDER BY id DESC
          LIMIT ?`,
    args: [tag, beforeId ?? null, beforeId ?? null, limit],
  });
  return res.rows as unknown as ScanSummary[];
}
