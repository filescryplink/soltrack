// Password protection for private scans.
//
// The user picks a password in the private-mode popup; only a scrypt hash
// (random salt per scan) is stored, never the password itself. Viewing or
// verifying a private scan later requires the same password. There is no
// recovery: a forgotten password means the scan cannot be opened again
// (it also never appears in the public history).
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const PREFIX = "scrypt:";
const SALT_BYTES = 16;
const KEY_BYTES = 32;

/** Hash a private-scan password for storage: scrypt:<saltHex>:<hashHex>. */
export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(password, salt, KEY_BYTES);
  return `${PREFIX}${salt.toString("hex")}:${hash.toString("hex")}`;
}

/** Constant-time check of a password against a stored scrypt hash. */
export function verifyPassword(
  password: string,
  stored: string | null,
): boolean {
  if (!stored || !stored.startsWith(PREFIX)) return false;
  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 2) return false;
  const salt = Buffer.from(parts[0], "hex");
  const expected = Buffer.from(parts[1], "hex");
  if (salt.length === 0 || expected.length !== KEY_BYTES) return false;
  const actual = scryptSync(password, salt, KEY_BYTES);
  return timingSafeEqual(actual, expected);
}

// Fixed application salt for the private-history lookup tag. All private
// scans made with the same password share one tag, so entering the
// password lists exactly those scans (no scan ID needed). The tag is a
// scrypt derivation, so guessing the password from a leaked tag still
// costs one scrypt run per guess; the per-scan salted hash above remains
// the check for viewing/verifying an individual scan.
const TAG_SALT = "soltrack-private-history-v1";

/** Lookup tag grouping private scans by password: scrypt hex. */
export function passwordTag(password: string): string {
  return scryptSync(password, TAG_SALT, KEY_BYTES).toString("hex");
}
