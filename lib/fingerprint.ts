// Audit Fingerprint — SHA-256 over the exact raw data a memo is built from.
//
// Every scan stores the raw CoinGecko + Solana RPC JSON first. The fingerprint
// is the SHA-256 of the canonical (key-sorted) form of those raw payloads.
// Anyone can recompute it from the stored scan (GET /api/diligence?scanId=N)
// and compare it with the fingerprint printed on the memo: if they match,
// the memo's numbers come from exactly the data shown — nothing was edited
// or invented after the fetch.
import { createHash } from "node:crypto";

/** JSON with object keys sorted recursively, so equal data hashes equally. */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts = keys.map(
    (k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`,
  );
  return `{${parts.join(",")}}`;
}

/** SHA-256 hex of the canonical form of the raw scan payloads. */
export function computeFingerprint(parts: {
  coingeckoToken: unknown;
  coingeckoPools: unknown;
  solana: unknown;
}): string {
  const canonical = canonicalStringify(parts);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Recompute the fingerprint from the stored raw JSON strings. */
export function verifyFingerprint(
  coingeckoTokenJson: string | null,
  coingeckoPoolsJson: string | null,
  solanaJson: string | null,
  fingerprint: string | null,
): boolean {
  if (!fingerprint) return false;
  try {
    const recomputed = computeFingerprint({
      coingeckoToken: JSON.parse(coingeckoTokenJson ?? "{}"),
      coingeckoPools: JSON.parse(coingeckoPoolsJson ?? "{}"),
      solana: JSON.parse(solanaJson ?? "{}"),
    });
    return recomputed === fingerprint;
  } catch {
    return false;
  }
}
