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

export interface CgHolder {
  rank?: number;
  address?: string;
  label?: string;
  /** Token balance as a UI-amount string (e.g. "1234.5"). */
  amount?: string;
  /** Share of total supply in percent, as a string. */
  percentage?: string;
  /** USD value of the holding, as a string. */
  value?: string;
}

export interface CgTopHoldersResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: {
      holders?: CgHolder[];
      last_updated_at?: string;
    };
  };
}

export interface CgTokenInfoHolders {
  count?: number;
  distribution_percentage?: {
    top_10?: number;
    "11_20"?: number;
    "21_40"?: number;
    rest?: number;
  };
  last_updated?: string;
}

export interface CgTokenInfoAttributes {
  holders?: CgTokenInfoHolders;
  mint_authority?: string | null;
  freeze_authority?: string | null;
  is_honeypot?: boolean;
}

export interface CgTokenInfoResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: CgTokenInfoAttributes;
  };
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

/**
 * Top holders for a Solana token address (GeckoTerminal onchain API).
 * Default is 10 holders; up to 40 on Solana via ?holders=40.
 */
export async function getTopHolders(
  address: string,
  holders = 40,
): Promise<CgTopHoldersResponse> {
  return (await cgGet(
    `/onchain/networks/solana/tokens/${address}/top_holders?holders=${holders}`,
  )) as CgTopHoldersResponse;
}

/** Token info incl. holder count + distribution for a Solana token address. */
export async function getTokenInfo(
  address: string,
): Promise<CgTokenInfoResponse> {
  return (await cgGet(
    `/onchain/networks/solana/tokens/${address}/info`,
  )) as CgTokenInfoResponse;
}
