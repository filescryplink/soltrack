// Encryption at rest for stored scan payloads (AES-256-GCM).
//
// When DATA_ENCRYPTION_KEY is set (32 bytes, base64 or 64-char hex), the
// four payload columns in the scans table (CoinGecko token/pools JSON,
// Solana JSON, memo JSON) are stored encrypted. The stored value is
// self-describing:
//
//   enc:v1:<base64(iv 12 bytes || ciphertext || auth tag 16 bytes)>
//
// with a fresh random IV per write. Reads are transparent: values without
// the `enc:v1:` prefix are legacy plaintext and are returned as-is, so old
// scans keep working after a key is introduced. The audit fingerprint is
// always computed over the plaintext, so verification is unchanged.
//
// When DATA_ENCRYPTION_KEY is unset, payloads are stored as plaintext so
// judges can run the app with zero extra setup. Production should set a
// key:  openssl rand -base64 32
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const PREFIX = "enc:v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

let cachedKey: Buffer | null | undefined;

/**
 * Parsed DATA_ENCRYPTION_KEY, or null when unset. Accepts the 32-byte key
 * as base64 (44 chars, e.g. `openssl rand -base64 32`) or as hex (64 chars,
 * e.g. `openssl rand -hex 32`) — both are common ways to generate one. A
 * set-but-invalid key throws a clear error instead of silently falling
 * back to plaintext.
 */
function getKey(): Buffer | null {
  if (cachedKey !== undefined) return cachedKey;
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (!raw) {
    cachedKey = null;
    return cachedKey;
  }
  // Hex first: a 64-char hex string is also valid base64 (it would decode
  // to 48 bytes), so it must be recognised as hex before the base64 path.
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    cachedKey = Buffer.from(raw, "hex");
    return cachedKey;
  }
  // Buffer.from(..., "base64") silently ignores invalid characters, so
  // validate the shape first to catch typos instead of deriving a wrong key.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 !== 0) {
    throw new Error(
      "DATA_ENCRYPTION_KEY is set but is neither base64 (32 bytes) nor hex (64 chars). Generate one with: openssl rand -base64 32",
    );
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error(
      `DATA_ENCRYPTION_KEY must decode to exactly 32 bytes for AES-256 (got ${key.length}). Generate one with: openssl rand -base64 32 (or openssl rand -hex 32)`,
    );
  }
  cachedKey = key;
  return cachedKey;
}

/** True when the stored value is an encrypted payload. */
export function isEncryptedPayload(value: string | null): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

/**
 * Encrypt a payload string for storage. Returns the plaintext unchanged
 * when no key is configured (zero-setup local/judge mode).
 */
export function encryptPayload(plaintext: string): string {
  const key = getKey();
  if (!key) return plaintext;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, ciphertext, tag]).toString("base64");
}

/**
 * Decrypt a stored payload. Legacy plaintext (no prefix) is returned
 * as-is, with or without a key configured. Encrypted values require the
 * matching key; a missing or wrong key throws a clear error.
 */
export function decryptPayload(stored: string | null): string | null {
  if (stored === null || !stored.startsWith(PREFIX)) return stored;
  const key = getKey();
  if (!key) {
    throw new Error(
      "Stored scan payload is encrypted but DATA_ENCRYPTION_KEY is not set. Set the key used when the scan was saved to read it.",
    );
  }
  const buf = Buffer.from(stored.slice(PREFIX.length), "base64");
  if (buf.length < IV_BYTES + TAG_BYTES) {
    throw new Error("Stored scan payload is corrupted (encrypted value too short).");
  }
  const iv = buf.subarray(0, IV_BYTES);
  const tag = buf.subarray(buf.length - TAG_BYTES);
  const ciphertext = buf.subarray(IV_BYTES, buf.length - TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error(
      "Failed to decrypt stored scan payload. DATA_ENCRYPTION_KEY does not match the key used when the scan was saved, or the stored value is corrupted.",
    );
  }
}
