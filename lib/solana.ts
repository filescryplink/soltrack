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
