// Solana JSON-RPC client (public mainnet endpoint by default).
// The public endpoint rate-limits getTokenLargestAccounts (HTTP 429) from
// shared IPs, so each call retries with backoff and falls through a list of
// public endpoints. A failed RPC call degrades gracefully (empty data) rather
// than failing the whole scan.

const DEFAULT_ENDPOINTS = [
  "https://api.mainnet-beta.solana.com",
  "https://rpc.ankr.com/solana",
  "https://ssc-dao.genesysgo.net",
];

function endpoints(): string[] {
  const extra = (process.env.SOLANA_RPC_URLS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const primary =
    process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  return [primary, ...extra, ...DEFAULT_ENDPOINTS.filter((e) => e !== primary)];
}

async function rpcOnce(
  url: string,
  method: string,
  params: unknown[],
): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Solana RPC ${method} failed: ${res.status}`);
  const json = (await res.json()) as {
    result?: unknown;
    error?: { message?: string; code?: number };
  };
  if (json.error)
    throw new Error(`Solana RPC ${method} error: ${json.error.message}`);
  return json.result;
}

async function rpc(method: string, params: unknown[]): Promise<unknown> {
  let lastError: unknown = null;
  for (const url of endpoints()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await rpcOnce(url, method, params);
      } catch (e) {
        lastError = e;
        // Brief backoff before retrying the same endpoint.
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`Solana RPC ${method} failed on all endpoints`);
}

export interface LargestAccount {
  address: string;
  amount: string;
  decimals: number;
  uiAmount: number | null;
  uiAmountString: string;
}

export interface TokenSupply {
  amount: string;
  decimals: number;
  uiAmount: number | null;
  uiAmountString: string;
}

/** Top 20 holder accounts for a token mint. */
export async function getTokenLargestAccounts(
  mint: string,
): Promise<{ value: LargestAccount[] }> {
  return (await rpc("getTokenLargestAccounts", [mint])) as {
    value: LargestAccount[];
  };
}

/** Total supply of a token mint. */
export async function getTokenSupply(mint: string): Promise<{
  value: TokenSupply;
}> {
  return (await rpc("getTokenSupply", [mint])) as { value: TokenSupply };
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Encode bytes as a base58 string (Solana pubkey format). */
export function base58Encode(source: Uint8Array): string {
  if (source.length === 0) return "";
  let zeroes = 0;
  let pbegin = 0;
  while (pbegin !== source.length && source[pbegin] === 0) {
    pbegin++;
    zeroes++;
  }
  const size = (((source.length - pbegin) * 138) / 100 + 1) >>> 0;
  const b58 = new Uint8Array(size);
  let length = 0;
  while (pbegin !== source.length) {
    let carry = source[pbegin];
    let i = 0;
    for (
      let it = size - 1;
      (carry !== 0 || i < length) && it !== -1;
      it--, i++
    ) {
      carry += (256 * b58[it]) >>> 0;
      b58[it] = carry % 58 >>> 0;
      carry = (carry / 58) >>> 0;
    }
    length = i;
    pbegin++;
  }
  let it = size - length;
  while (it !== size && b58[it] === 0) it++;
  let str = "1".repeat(zeroes);
  for (; it < size; ++it) str += BASE58_ALPHABET.charAt(b58[it]);
  return str;
}

export interface MintAuthorities {
  /** True when the mint account data was actually read. */
  available: boolean;
  /** Base58 mint authority, null when revoked. Null with available=false means unknown. */
  mintAuthority: string | null;
  /** Base58 freeze authority, null when none set. */
  freezeAuthority: string | null;
  slot: number | null;
  rawBase64: string | null;
}

/**
 * Read the SPL Token mint account directly from RPC and parse its
 * authorities. Mint layout (82 bytes): mintAuthorityOption u32 @0,
 * mintAuthority pubkey @4, supply u64 @36, decimals u8 @44,
 * isInitialized u8 @45, freezeAuthorityOption u32 @46,
 * freezeAuthority pubkey @50. A null authority means it was revoked
 * (mint) or never set (freeze) — verified from the raw bytes, not a
 * third-party flag.
 */
export async function getMintAuthorities(
  mint: string,
): Promise<MintAuthorities> {
  const res = (await rpc("getAccountInfo", [
    mint,
    { encoding: "base64" },
  ])) as {
    context?: { slot?: number };
    value: { data?: [string, string] } | null;
  };
  const slot = res.context?.slot ?? null;
  const data = res.value?.data?.[0] ?? null;
  if (!data) {
    return {
      available: false,
      mintAuthority: null,
      freezeAuthority: null,
      slot,
      rawBase64: null,
    };
  }
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 82) {
    throw new Error("Mint account data too short to parse authorities");
  }
  const mintOpt = bytes.readUInt32LE(0);
  const freezeOpt = bytes.readUInt32LE(46);
  return {
    available: true,
    mintAuthority:
      mintOpt === 1 ? base58Encode(bytes.subarray(4, 36)) : null,
    freezeAuthority:
      freezeOpt === 1 ? base58Encode(bytes.subarray(50, 82)) : null,
    slot,
    rawBase64: data,
  };
}
