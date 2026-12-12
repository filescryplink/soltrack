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

export interface Token2022Extension {
  /** Extension type id from the TLV entry. */
  type: number;
  /** Human-readable extension name. */
  name: string;
  /** Transfer fee in basis points (TransferFeeConfig only). */
  transferFeeBps?: number;
  /** Permanent delegate wallet (PermanentDelegate only). */
  delegate?: string;
  /** Transfer hook program id (TransferHook only). */
  hookProgramId?: string;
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
  /** Program that owns the mint account (classic SPL Token or Token-2022). */
  ownerProgram?: string | null;
  /** True when the mint is a Token-2022 mint. */
  isToken2022?: boolean;
  /** Parsed Token-2022 mint extensions (empty for classic SPL mints). */
  extensions?: Token2022Extension[];
}

export const TOKEN_2022_PROGRAM =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const EXTENSION_NAMES: Record<number, string> = {
  1: "TransferFeeConfig",
  3: "MintCloseAuthority",
  4: "ConfidentialTransferMint",
  6: "DefaultAccountState",
  7: "ImmutableOwner",
  8: "MemoTransfer",
  9: "NonTransferable",
  10: "InterestBearingConfig",
  11: "CpiGuard",
  12: "PermanentDelegate",
  14: "TransferHook",
  15: "ConfidentialTransferFeeConfig",
  18: "MetadataPointer",
  19: "TokenMetadata",
  20: "GroupPointer",
  21: "TokenGroup",
  22: "GroupMemberPointer",
  23: "TokenGroupMember",
};

/**
 * Parse Token-2022 mint extensions from raw mint account bytes. Layout:
 * 82-byte base mint, padded to 165 bytes, account-type byte at 165
 * (1 = Mint), then TLV entries from 166: type u16 LE, length u16 LE,
 * value. Defensive: stops at the first malformed entry and returns what
 * parsed cleanly.
 */
export function parseToken2022Extensions(
  bytes: Buffer,
): Token2022Extension[] {
  const out: Token2022Extension[] = [];
  if (bytes.length <= 166) return out;
  let offset = 166;
  while (offset + 4 <= bytes.length) {
    const type = bytes.readUInt16LE(offset);
    const length = bytes.readUInt16LE(offset + 2);
    const start = offset + 4;
    if (type === 0 || start + length > bytes.length) break;
    const value = bytes.subarray(start, start + length);
    const ext: Token2022Extension = {
      type,
      name: EXTENSION_NAMES[type] ?? `Extension${type}`,
    };
    try {
      if (type === 1 && value.length >= 108) {
        // TransferFeeConfig: authority 32 + withdraw authority 32 +
        // withheld u64 + older fee (epoch u64, max fee u64, bps u16) +
        // newer fee (epoch u64, max fee u64, bps u16 @106).
        ext.transferFeeBps = value.readUInt16LE(106);
      } else if (type === 12 && value.length >= 32) {
        ext.delegate = base58Encode(value.subarray(0, 32));
      } else if (type === 14 && value.length >= 64) {
        // TransferHook: authority 32 + program id 32.
        ext.hookProgramId = base58Encode(value.subarray(32, 64));
      }
    } catch {
      // Keep the extension name even if its value did not parse.
    }
    out.push(ext);
    offset = start + length;
  }
  return out;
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
    value: { data?: [string, string]; owner?: string } | null;
  };
  const slot = res.context?.slot ?? null;
  const data = res.value?.data?.[0] ?? null;
  const ownerProgram = res.value?.owner ?? null;
  if (!data) {
    return {
      available: false,
      mintAuthority: null,
      freezeAuthority: null,
      slot,
      rawBase64: null,
      ownerProgram,
      isToken2022: ownerProgram === TOKEN_2022_PROGRAM,
      extensions: [],
    };
  }
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 82) {
    throw new Error("Mint account data too short to parse authorities");
  }
  const mintOpt = bytes.readUInt32LE(0);
  const freezeOpt = bytes.readUInt32LE(46);
  const isToken2022 = ownerProgram === TOKEN_2022_PROGRAM;
  return {
    available: true,
    mintAuthority:
      mintOpt === 1 ? base58Encode(bytes.subarray(4, 36)) : null,
    freezeAuthority:
      freezeOpt === 1 ? base58Encode(bytes.subarray(50, 82)) : null,
    slot,
    rawBase64: data,
    ownerProgram,
    isToken2022,
    extensions: isToken2022 ? parseToken2022Extensions(bytes) : [],
  };
}
