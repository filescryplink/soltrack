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
    // Status only — upstream response bodies never reach the client.
    const err = new Error(
      `CoinGecko request failed: ${res.status}`,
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
  /**
   * Honeypot status as reported by CoinGecko. In practice this is the
   * string "unknown" for most Solana tokens; only an explicit true/"yes"
   * counts as flagged (see computeDeepCheck normalization).
   */
  is_honeypot?: boolean | string | null;
  /** Deployer wallet address (deep check). */
  developer_address?: string | null;
  /** Share of supply held by the developer wallet, in percent. */
  developer_holding_percentage?: number | null;
  /** GeckoTerminal trust score 0-100 with per-area breakdown. */
  gt_score?: number | null;
  gt_score_details?: {
    pool?: number;
    transaction?: number;
    creation?: number;
    info?: number;
    holders?: number;
  } | null;
  websites?: string[];
  twitter_handle?: string | null;
  telegram_handle?: string | null;
  discord_url?: string | null;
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

export interface CgTradeAttributes {
  block_timestamp?: string;
  tx_hash?: string;
  tx_from_address?: string;
  kind?: "buy" | "sell";
  volume_in_usd?: string;
  /** GeckoTerminal flags trades that look like wash/bot activity. */
  is_anomalous?: boolean;
}

export interface CgTradesResponse {
  data?: { id?: string; type?: string; attributes?: CgTradeAttributes }[];
}

/**
 * Recent trades on a pool (up to 300), newest first. Each trade carries
 * the trader wallet, buy/sell kind, USD volume and an anomalous flag —
 * the raw material for the deep-check trade-flow analysis.
 */
export async function getPoolTrades(
  poolAddress: string,
): Promise<CgTradesResponse> {
  return (await cgGet(
    `/onchain/networks/solana/pools/${poolAddress}/trades`,
  )) as CgTradesResponse;
}

export interface CgHoldersChartResponse {
  data?: {
    id?: string;
    type?: string;
    attributes?: {
      /** [ISO timestamp, holder count] pairs, oldest first. */
      token_holders_list?: [string, number][];
    };
  };
}

/** Holder-count history for a token (daily snapshots). */
export async function getHoldersChart(
  address: string,
  days = 30,
): Promise<CgHoldersChartResponse> {
  return (await cgGet(
    `/onchain/networks/solana/tokens/${address}/holders_chart?days=${days}`,
  )) as CgHoldersChartResponse;
}
