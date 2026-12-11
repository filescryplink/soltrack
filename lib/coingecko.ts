// CoinGecko API client (pro API — the Long Tail hackathon Analyst key is a pro key).
const BASE = "https://pro-api.coingecko.com/api/v3";

function apiKey(): string {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set");
  return key;
}

async function cgGet(path: string): Promise<unknown> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "x-cg-pro-api-key": apiKey(), accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(
      `CoinGecko ${path} failed: ${res.status} ${text.slice(0, 200)}`,
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export interface CgTokenAttributes {
  address?: string;
  name?: string;
  symbol?: string;
  image_url?: string;
  coingecko_coin_id?: string | null;
  decimals?: number;
  total_supply?: string;
  price_usd?: string;
  fdv_usd?: string;
  total_reserve_in_usd?: string;
  market_cap_usd?: string;
  volume_usd?: { h24?: string };
  price_change_percentage?: { h1?: string; h24?: string };
}

export interface CgTokenResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: CgTokenAttributes;
  };
}

export interface CgPoolAttributes {
  address?: string;
  name?: string;
  base_token_price_usd?: string;
  quote_token_price_usd?: string;
  reserve_in_usd?: string;
  pool_created_at?: string;
  fdv_usd?: string;
  market_cap_usd?: string;
  price_change_percentage?: { h24?: string };
  volume_usd?: { h24?: string };
  transactions?: { h24?: { buys?: number; sells?: number } };
}

export interface CgPool {
  id?: string;
  attributes?: CgPoolAttributes;
  relationships?: {
    dex?: { data?: { id?: string } };
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
  };
}

export interface CgPoolsResponse {
  data?: CgPool[];
}

/** Token market data for a Solana token address (GeckoTerminal onchain API). */
export async function getToken(address: string): Promise<CgTokenResponse> {
  return (await cgGet(
    `/onchain/networks/solana/tokens/${address}`,
  )) as CgTokenResponse;
}

/** Liquidity pools for a Solana token address, best pool first. */
export async function getTokenPools(address: string): Promise<CgPoolsResponse> {
  return (await cgGet(
    `/onchain/networks/solana/tokens/${address}/pools`,
  )) as CgPoolsResponse;
}
