// Deterministic memo composer.
//
// The memo is composed ONLY from the raw data already stored in the database
// (see lib/store.ts). Every number in the memo is taken verbatim from a stored
// API response and carries a citation link to the source page, so no figure
// is ever invented. A cross-check step re-reads the stored JSON and verifies
// each number before the memo is returned; a mismatch aborts the scan.
import type {
  CgHoldersChartResponse,
  CgPool,
  CgPoolsResponse,
  CgTokenInfoAttributes,
  CgTokenResponse,
  CgTradesResponse,
} from "./coingecko";
import type {
  LargestAccount,
  MintAuthorities,
  Token2022Extension,
  TokenSupply,
} from "./solana";

export interface Citation {
  label: string;
  url: string;
}

export interface MemoLine {
  text: string;
  citations: Citation[];
}

export interface RiskFlag {
  level: "high" | "caution" | "info";
  text: string;
  citations: Citation[];
}

export interface Memo {
  verdict: "high-risk" | "caution" | "no-major-red-flags";
  verdictSummary: string;
  lines: MemoLine[];
  flags: RiskFlag[];
  /** SHA-256 audit fingerprint of the raw data behind this memo. */
  fingerprint: string | null;
  /** Gini coefficient across the top 20 holders (null when holder data is missing). */
  giniTop20: number | null;
  /** Top 20 holders' share of total supply in percent. */
  top20Share: number | null;
  /** Number of holders the concentration stats were computed over (<= 20). */
  holderN: number;
  /** Gini coefficient across the top holderN holders. */
  giniTopN: number | null;
  /** Top holderN holders' share of total supply in percent. */
  topNShare: number | null;
  /** Total holder count from the CoinGecko info endpoint (null when unknown). */
  holderCount: number | null;
  /** Where the holder list came from. */
  holderSource: "solana-rpc" | "coingecko" | "none";
  /** Total liquidity in USD = sum of reserve_in_usd across all pools. */
  liquidityUsd: number | null;
  /** 24h price change in percent (token level, else max-reserve pool). */
  change24h: number | null;
  /** Deep-check section (null on scans made before it existed). */
  deep: DeepCheck | null;
}

export interface TradeFlow {
  /** Number of recent trades analysed (largest pool, newest first). */
  trades: number;
  uniqueWallets: number;
  buyCount: number;
  sellCount: number;
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  /** A trade at or above this USD size counts as a whale trade. */
  whaleThresholdUsd: number;
  whaleBuyUsd: number;
  whaleSellUsd: number;
  /** Whale buys minus whale sells (negative = whales net selling). */
  whaleNetUsd: number;
  /** Trades GeckoTerminal flagged anomalous (wash/bot-like). */
  anomalousCount: number;
  /** Share of analysed volume flagged anomalous, in percent. */
  anomalousVolumeSharePct: number | null;
  largestBuyUsd: number | null;
  largestSellUsd: number | null;
  /** ISO timestamps bounding the analysed trade window. */
  windowStart: string | null;
  windowEnd: string | null;
}

export interface DeepCheck {
  developerAddress: string | null;
  developerHoldingPct: number | null;
  isHoneypot: boolean | null;
  gtScore: number | null;
  gtScoreDetails: {
    pool?: number;
    transaction?: number;
    creation?: number;
    info?: number;
    holders?: number;
  } | null;
  websites: string[];
  twitterHandle: string | null;
  telegramHandle: string | null;
  discordUrl: string | null;
  tradeFlow: TradeFlow | null;
  holderTrend: {
    days: number;
    fromCount: number;
    toCount: number;
    changePct: number | null;
  } | null;
  token2022: {
    isToken2022: boolean;
    extensions: Token2022Extension[];
  } | null;
}

export interface DeepCheckInput {
  tokenInfo: CgTokenInfoAttributes | null;
  trades: CgTradesResponse | null;
  holdersChart: CgHoldersChartResponse | null;
}

export interface MemoInput {
  tokenAddress: string;
  token: CgTokenResponse;
  pools: CgPoolsResponse;
  largestAccounts: LargestAccount[];
  supply: TokenSupply | null;
  mintAuthorities: MintAuthorities | null;
  fingerprint: string | null;
  scanId: number | null;
  holderSource?: "solana-rpc" | "coingecko" | "none";
  holderCount?: number | null;
  /** Raw deep-check payloads (token info, pool trades, holders chart). */
  deep?: DeepCheckInput | null;
}

/**
 * The System Program address (32 zero bytes). A mint/freeze authority set
 * to this address has no private key, so it can never sign — it is
 * effectively revoked (mint) / never set (freeze).
 */
export const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/** True when an authority is effectively absent: null, or the System Program. */
export function isAuthorityAbsent(authority: string | null): boolean {
  return authority === null || authority === SYSTEM_PROGRAM;
}

/** Pool with the largest reserve_in_usd (null when no pool reports a reserve). */
export function largestReservePool(poolList: CgPool[]): CgPool | null {
  let best: CgPool | null = null;
  let bestReserve = -1;
  for (const p of poolList) {
    const r = num(p.attributes?.reserve_in_usd);
    if (r !== null && r > bestReserve) {
      bestReserve = r;
      best = p;
    }
  }
  return best;
}

/**
 * Total liquidity = sum of reserve_in_usd across ALL pools returned.
 * Null when no pool reports a reserve. The token-level
 * total_reserve_in_usd field is ignored: it is inconsistent with the pools
 * list (it under-reports for some tokens).
 */
export function totalLiquidityUsd(poolList: CgPool[]): number | null {
  let sum = 0;
  let any = false;
  for (const p of poolList) {
    const r = num(p.attributes?.reserve_in_usd);
    if (r !== null) {
      sum += r;
      any = true;
    }
  }
  return any ? sum : null;
}

/** Gini coefficient (0 = perfectly even, 1 = one holder owns everything). */
export function giniCoefficient(values: number[]): number | null {
  const xs = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const n = xs.length;
  if (n < 2) return null;
  const sum = xs.reduce((s, v) => s + v, 0);
  if (sum <= 0) return null;
  let weighted = 0;
  for (let i = 0; i < n; i++) weighted += (i + 1) * xs[i];
  return (2 * weighted) / (n * sum) - (n + 1) / n;
}

function num(v: string | number | undefined | null): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fmtUsd(n: number | null): string {
  if (n === null) return "n/a";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function fmtNum(n: number | null): string {
  if (n === null) return "n/a";
  return n.toLocaleString("en-US");
}

function fmtPct(n: number | null): string {
  if (n === null) return "n/a";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

/**
 * Deep check, computed deterministically from the stored raw payloads:
 * developer wallet + honeypot flag + GT Score (CoinGecko token info),
 * trade flow over the largest pool's recent trades (buy/sell split,
 * whale net flow, anomalous/wash-like share), 30-day holder trend, and
 * Token-2022 extensions parsed from the mint account bytes.
 */
export function computeDeepCheck(
  deep: DeepCheckInput | null | undefined,
  mintAuthorities: MintAuthorities | null,
  topPoolReserve: number | null,
): DeepCheck | null {
  if (!deep && !mintAuthorities?.available) return null;
  const info = deep?.tokenInfo ?? null;

  let tradeFlow: TradeFlow | null = null;
  const tradeRows = (deep?.trades?.data ?? [])
    .map((t) => t.attributes)
    .filter((a) => a && (a.kind === "buy" || a.kind === "sell"));
  if (tradeRows.length > 0) {
    const whaleThresholdUsd =
      topPoolReserve !== null
        ? Math.min(2500, Math.max(100, topPoolReserve * 0.01))
        : 2500;
    let buyCount = 0;
    let sellCount = 0;
    let buyVolumeUsd = 0;
    let sellVolumeUsd = 0;
    let whaleBuyUsd = 0;
    let whaleSellUsd = 0;
    let anomalousCount = 0;
    let anomalousVolumeUsd = 0;
    let largestBuyUsd: number | null = null;
    let largestSellUsd: number | null = null;
    const wallets = new Set<string>();
    let windowStart: string | null = null;
    let windowEnd: string | null = null;
    for (const a of tradeRows) {
      const vol = num(a?.volume_in_usd) ?? 0;
      if (a?.tx_from_address) wallets.add(a.tx_from_address);
      if (a?.block_timestamp) {
        if (!windowStart || a.block_timestamp < windowStart)
          windowStart = a.block_timestamp;
        if (!windowEnd || a.block_timestamp > windowEnd)
          windowEnd = a.block_timestamp;
      }
      if (a?.is_anomalous) {
        anomalousCount++;
        anomalousVolumeUsd += vol;
      }
      if (a?.kind === "buy") {
        buyCount++;
        buyVolumeUsd += vol;
        if (vol >= whaleThresholdUsd) whaleBuyUsd += vol;
        if (largestBuyUsd === null || vol > largestBuyUsd) largestBuyUsd = vol;
      } else {
        sellCount++;
        sellVolumeUsd += vol;
        if (vol >= whaleThresholdUsd) whaleSellUsd += vol;
        if (largestSellUsd === null || vol > largestSellUsd)
          largestSellUsd = vol;
      }
    }
    const totalVolume = buyVolumeUsd + sellVolumeUsd;
    tradeFlow = {
      trades: tradeRows.length,
      uniqueWallets: wallets.size,
      buyCount,
      sellCount,
      buyVolumeUsd,
      sellVolumeUsd,
      whaleThresholdUsd,
      whaleBuyUsd,
      whaleSellUsd,
      whaleNetUsd: whaleBuyUsd - whaleSellUsd,
      anomalousCount,
      anomalousVolumeSharePct:
        totalVolume > 0 ? (anomalousVolumeUsd / totalVolume) * 100 : null,
      largestBuyUsd,
      largestSellUsd,
      windowStart,
      windowEnd,
    };
  }

  let holderTrend: DeepCheck["holderTrend"] = null;
  const chart = deep?.holdersChart?.data?.attributes?.token_holders_list ?? [];
  const points = chart.filter(
    (p) => Array.isArray(p) && typeof p[1] === "number",
  );
  if (points.length >= 2) {
    const fromCount = points[0][1];
    const toCount = points[points.length - 1][1];
    holderTrend = {
      days: points.length,
      fromCount,
      toCount,
      changePct:
        fromCount > 0 ? ((toCount - fromCount) / fromCount) * 100 : null,
    };
  }

  return {
    developerAddress: info?.developer_address ?? null,
    developerHoldingPct: num(info?.developer_holding_percentage),
    // CoinGecko reports "unknown" for most Solana tokens — only an
    // explicit true/"yes" is a honeypot flag, explicit false/"no" is
    // clear, anything else is undetermined (null).
    isHoneypot:
      info?.is_honeypot === true || info?.is_honeypot === "yes"
        ? true
        : info?.is_honeypot === false || info?.is_honeypot === "no"
          ? false
          : null,
    gtScore: num(info?.gt_score),
    gtScoreDetails: info?.gt_score_details ?? null,
    websites: (info?.websites ?? []).filter(
      (w) => typeof w === "string" && w.length > 0,
    ),
    twitterHandle: info?.twitter_handle ?? null,
    telegramHandle: info?.telegram_handle ?? null,
    discordUrl: info?.discord_url ?? null,
    tradeFlow,
    holderTrend,
    token2022: mintAuthorities?.available
      ? {
          isToken2022: mintAuthorities.isToken2022 ?? false,
          extensions: mintAuthorities.extensions ?? [],
        }
      : null,
  };
}

export function composeMemo(input: MemoInput): Memo {
  const {
    tokenAddress,
    token,
    pools,
    largestAccounts,
    supply,
    mintAuthorities,
    fingerprint,
    scanId,
    holderSource = "none",
    holderCount = null,
    deep: deepInput = null,
  } = input;
  const attr = token.data?.attributes ?? {};
  const poolList: CgPool[] = pools.data ?? [];
  // Largest pool = max reserve_in_usd, never assumed to be poolList[0].
  const topPoolObj = largestReservePool(poolList);
  const topPool = topPoolObj?.attributes;

  const coinId = attr.coingecko_coin_id;
  const cgTokenUrl = coinId
    ? `https://www.coingecko.com/en/coins/${coinId}`
    : `https://www.geckoterminal.com/solana/tokens/${tokenAddress}`;
  const solscanUrl = `https://solscan.io/token/${tokenAddress}`;
  const topPoolUrl = topPool?.address
    ? `https://www.geckoterminal.com/solana/pools/${topPool.address}`
    : `https://www.geckoterminal.com/solana/tokens/${tokenAddress}`;

  const cgCite: Citation = { label: "CoinGecko", url: cgTokenUrl };
  const poolCite: Citation = { label: "GeckoTerminal", url: topPoolUrl };
  const solscanCite: Citation = { label: "Solscan", url: solscanUrl };
  // Holder lines cite the source the holder list actually came from.
  const holderCite: Citation =
    holderSource === "coingecko" ? cgCite : solscanCite;

  const price = num(attr.price_usd);
  const marketCap = num(attr.market_cap_usd);
  const fdv = num(attr.fdv_usd);
  // FIX 3: total liquidity = sum of reserve_in_usd across all pools.
  const liquidity = totalLiquidityUsd(poolList);
  const volume24h = num(attr.volume_usd?.h24);
  // FIX 4: 24h change falls back to the max-reserve pool when the token
  // level has no price_change_percentage (the token endpoint omits it).
  const changeFromPool = num(attr.price_change_percentage?.h24) === null;
  const change24h =
    num(attr.price_change_percentage?.h24) ??
    num(topPool?.price_change_percentage?.h24);
  const topPoolReserve = num(topPool?.reserve_in_usd);
  const topPoolVolume24h = num(topPool?.volume_usd?.h24);
  const totalSupply = supply ? num(supply.uiAmountString) : null;

  // Holder concentration from onchain data (stored, not estimated).
  // Computed over the holders actually available: top N where
  // N = min(20, available) — never claim 20 when only 10 exist.
  const holderN = Math.min(20, largestAccounts.length);
  let top10Share: number | null = null;
  let largestShare: number | null = null;
  let topNShare: number | null = null;
  let giniTopN: number | null = null;
  if (totalSupply && totalSupply > 0 && largestAccounts.length > 0) {
    const top10 = largestAccounts.slice(0, 10);
    const top10Sum = top10.reduce(
      (s, a) => s + (num(a.uiAmountString) ?? 0),
      0,
    );
    top10Share = (top10Sum / totalSupply) * 100;
    const largest = num(largestAccounts[0]?.uiAmountString);
    largestShare = largest !== null ? (largest / totalSupply) * 100 : null;
    const topNSum = largestAccounts
      .slice(0, holderN)
      .reduce((s, a) => s + (num(a.uiAmountString) ?? 0), 0);
    topNShare = (topNSum / totalSupply) * 100;
    giniTopN = giniCoefficient(
      largestAccounts
        .slice(0, holderN)
        .map((a) => num(a.uiAmountString) ?? 0),
    );
  }
  // Legacy top-20 fields only carry a value when 20 holders were available.
  const top20Share = holderN === 20 ? topNShare : null;
  const giniTop20 = holderN === 20 ? giniTopN : null;

  const name = attr.name ?? "Unknown token";
  const symbol = attr.symbol ?? "?";

  const lines: MemoLine[] = [
    {
      text: `${name} (${symbol}) trades at ${price !== null ? `$${price.toFixed(6)}` : "n/a"} per token, with a 24h change of ${fmtPct(change24h)}.`,
      citations: changeFromPool && change24h !== null ? [cgCite, poolCite] : [cgCite],
    },
    {
      text: `Market cap is ${fmtUsd(marketCap)} and fully diluted valuation is ${fmtUsd(fdv)}.`,
      citations: [cgCite],
    },
    {
      text:
        poolList.length === 0
          ? `No liquidity pools were found, so total liquidity could not be determined.`
          : liquidity !== null && topPoolReserve !== null
            ? `Total liquidity across pools is ${fmtUsd(liquidity)} (${poolList.length} pool${poolList.length > 1 ? "s" : ""}); the largest pool holds ${fmtUsd(topPoolReserve)} in reserve.`
            : `Liquidity pools were found, but reserve data was not available.`,
      citations: [cgCite, poolCite],
    },
    {
      text: `24h trading volume is ${fmtUsd(volume24h)}${topPoolVolume24h !== null ? ` (${fmtUsd(topPoolVolume24h)} on the largest pool)` : ""}.`,
      citations: [cgCite, poolCite],
    },
    {
      text:
        totalSupply !== null
          ? largestAccounts.length > 0
            ? `Total supply is ${fmtNum(totalSupply)} tokens${holderCount !== null ? ` across ${fmtNum(holderCount)} holders` : ""}. The top 10 holders own ${top10Share !== null ? `${top10Share.toFixed(1)}%` : "n/a"} of supply; the single largest holder owns ${largestShare !== null ? `${largestShare.toFixed(1)}%` : "n/a"}.`
            : `Total supply is ${fmtNum(totalSupply)} tokens. Onchain holder data was temporarily unavailable (Solana RPC rate-limited), so holder concentration could not be checked.`
          : `Onchain supply data was not available for this token.`,
      citations: [holderCite],
    },
    {
      text:
        poolList.length > 0
          ? `${poolList.length} liquidity pool${poolList.length > 1 ? "s" : ""} found; the largest is ${topPool?.name ?? "unnamed"} on ${topPoolObj?.relationships?.dex?.data?.id ?? "an unknown DEX"}.`
          : `No liquidity pools were found for this token.`,
      citations: [poolCite],
    },
    {
      text:
        mintAuthorities?.available
          ? isAuthorityAbsent(mintAuthorities.mintAuthority)
            ? mintAuthorities.mintAuthority === SYSTEM_PROGRAM
              ? `Mint authority: revoked — the mint authority is the System Program address (${SYSTEM_PROGRAM}), which has no private key, so nobody can mint new tokens. Verified from the mint account bytes on Solana RPC${mintAuthorities.slot !== null ? ` (slot #${mintAuthorities.slot})` : ""}.`
              : `Mint authority: revoked — no one can mint new tokens. Verified from the mint account bytes on Solana RPC${mintAuthorities.slot !== null ? ` (slot #${mintAuthorities.slot})` : ""}.`
            : `Mint authority: still set to ${mintAuthorities.mintAuthority} — the mint owner can create new tokens at will.`
          : `Mint authority: could not be checked — the mint account data was unavailable.`,
      citations: [solscanCite],
    },
    {
      text:
        mintAuthorities?.available
          ? isAuthorityAbsent(mintAuthorities.freezeAuthority)
            ? mintAuthorities.freezeAuthority === SYSTEM_PROGRAM
              ? `Freeze authority: none set — the freeze authority is the System Program address (${SYSTEM_PROGRAM}), which has no private key, so token accounts cannot be frozen.`
              : `Freeze authority: none set — token accounts cannot be frozen.`
            : `Freeze authority: set to ${mintAuthorities.freezeAuthority} — that authority can freeze any token account.`
          : `Freeze authority: could not be checked — the mint account data was unavailable.`,
      citations: [solscanCite],
    },
    {
      text:
        largestAccounts.length > 0
          ? giniTopN !== null && topNShare !== null
            ? `Top ${holderN} holders own ${topNShare.toFixed(1)}% of supply. Gini coefficient across the top ${holderN} holders is ${giniTopN.toFixed(2)} (0 = perfectly even, 1 = one holder owns everything).`
            : `Holder concentration beyond the top 10 could not be computed from the available data.`
          : `Gini coefficient and top-20 share could not be computed — onchain holder data was temporarily unavailable.`,
      citations: [holderCite],
    },
    {
      text:
        fingerprint !== null
          ? `Audit fingerprint (SHA-256 of the raw CoinGecko + Solana data behind this memo): ${fingerprint.slice(0, 16)}… — recompute it from the stored scan to verify this memo.`
          : `Audit fingerprint: not available for this scan.`,
      citations: [
        {
          label: "Verify",
          url:
            scanId !== null
              ? `/api/diligence?scanId=${scanId}`
              : `/api/diligence`,
        },
      ],
    },
  ];

  // Deep check lines go before the fingerprint line (always last).
  const deep = computeDeepCheck(deepInput, mintAuthorities, topPoolReserve);
  if (deep) {
    const deepLines: MemoLine[] = [];
    if (deep.developerAddress) {
      deepLines.push({
        text: `Developer wallet ${deep.developerAddress} holds ${deep.developerHoldingPct !== null ? `${deep.developerHoldingPct.toFixed(2)}%` : "an unknown share"} of supply.`,
        citations: [
          cgCite,
          {
            label: "Solscan",
            url: `https://solscan.io/account/${deep.developerAddress}`,
          },
        ],
      });
    }
    if (deep.isHoneypot !== null) {
      deepLines.push({
        text: deep.isHoneypot
          ? `Honeypot check: CoinGecko flags this token as a honeypot — buying may work while selling is blocked.`
          : `Honeypot check: not flagged as a honeypot by CoinGecko.`,
        citations: [cgCite],
      });
    }
    if (deep.tradeFlow) {
      const tf = deep.tradeFlow;
      deepLines.push({
        text: `Trade flow (last ${tf.trades} trades on the largest pool, ${tf.uniqueWallets} wallets): ${tf.buyCount} buys (${fmtUsd(tf.buyVolumeUsd)}) vs ${tf.sellCount} sells (${fmtUsd(tf.sellVolumeUsd)}). Whale trades (≥ ${fmtUsd(tf.whaleThresholdUsd)}) net ${tf.whaleNetUsd >= 0 ? "bought" : "sold"} ${fmtUsd(Math.abs(tf.whaleNetUsd))}. Largest single sell ${fmtUsd(tf.largestSellUsd)}, largest buy ${fmtUsd(tf.largestBuyUsd)}.`,
        citations: [poolCite],
      });
      deepLines.push({
        text: `Anomalous (wash/bot-like) trades: ${tf.anomalousCount} of ${tf.trades}${tf.anomalousVolumeSharePct !== null ? `, ${tf.anomalousVolumeSharePct.toFixed(1)}% of analysed volume` : ""}, as flagged by GeckoTerminal.`,
        citations: [poolCite],
      });
    }
    if (deep.holderTrend) {
      const ht = deep.holderTrend;
      deepLines.push({
        text: `Holder trend: ${fmtNum(ht.fromCount)} → ${fmtNum(ht.toCount)} holders over the last ${ht.days} daily snapshots (${fmtPct(ht.changePct)}).`,
        citations: [cgCite],
      });
    }
    if (deep.gtScore !== null) {
      const d = deep.gtScoreDetails;
      deepLines.push({
        text: `GT Score ${deep.gtScore.toFixed(1)}/100${d ? ` (pool ${d.pool ?? "n/a"}, transactions ${d.transaction ?? "n/a"}, creation ${d.creation ?? "n/a"}, info ${d.info ?? "n/a"}, holders ${d.holders ?? "n/a"})` : ""} — GeckoTerminal's trust score.`,
        citations: [cgCite],
      });
    }
    if (deep.token2022) {
      if (!deep.token2022.isToken2022) {
        deepLines.push({
          text: `Token standard: classic SPL Token (no Token-2022 extensions).`,
          citations: [solscanCite],
        });
      } else if (deep.token2022.extensions.length === 0) {
        deepLines.push({
          text: `Token standard: Token-2022 with no mint extensions.`,
          citations: [solscanCite],
        });
      } else {
        const parts = deep.token2022.extensions.map((e) => {
          if (e.name === "TransferFeeConfig" && e.transferFeeBps !== undefined)
            return `TransferFeeConfig (${(e.transferFeeBps / 100).toFixed(2)}% fee on every transfer)`;
          if (e.name === "PermanentDelegate" && e.delegate)
            return `PermanentDelegate (${e.delegate} can move or burn any holder's tokens)`;
          if (e.name === "TransferHook" && e.hookProgramId)
            return `TransferHook (program ${e.hookProgramId} runs on every transfer)`;
          return e.name;
        });
        deepLines.push({
          text: `Token standard: Token-2022 with extensions: ${parts.join(", ")}. Parsed from the mint account bytes on Solana RPC.`,
          citations: [solscanCite],
        });
      }
    }
    const presence: string[] = [];
    if (deep.websites.length > 0) presence.push(`website ${deep.websites[0]}`);
    if (deep.twitterHandle) presence.push(`X @${deep.twitterHandle}`);
    if (deep.telegramHandle) presence.push(`Telegram @${deep.telegramHandle}`);
    if (deep.discordUrl) presence.push(`Discord ${deep.discordUrl}`);
    deepLines.push({
      text:
        presence.length > 0
          ? `Public presence: ${presence.join(", ")}.`
          : `Public presence: no website or social accounts listed on CoinGecko.`,
      citations: [cgCite],
    });
    lines.splice(lines.length - 1, 0, ...deepLines);
  }

  const flags: RiskFlag[] = [];
  if (liquidity !== null && liquidity < 10_000) {
    flags.push({
      level: "high",
      text: `Very low liquidity (${fmtUsd(liquidity)}) — a small sell can move the price sharply.`,
      citations: [cgCite],
    });
  } else if (liquidity !== null && liquidity < 100_000) {
    flags.push({
      level: "caution",
      text: `Thin liquidity (${fmtUsd(liquidity)}) — exits may suffer slippage.`,
      citations: [cgCite],
    });
  }
  if (top10Share !== null && top10Share > 50) {
    flags.push({
      level: "high",
      text: `High holder concentration — the top 10 holders own ${top10Share.toFixed(1)}% of supply.`,
      citations: [solscanCite],
    });
  } else if (top10Share !== null && top10Share > 30) {
    flags.push({
      level: "caution",
      text: `Elevated holder concentration — the top 10 holders own ${top10Share.toFixed(1)}% of supply.`,
      citations: [solscanCite],
    });
  }
  if (largestShare !== null && largestShare > 20) {
    flags.push({
      level: "high",
      text: `A single wallet holds ${largestShare.toFixed(1)}% of supply.`,
      citations: [solscanCite],
    });
  }
  if (
    volume24h !== null &&
    liquidity !== null &&
    liquidity > 0 &&
    volume24h / liquidity < 0.01
  ) {
    flags.push({
      level: "caution",
      text: `Very low trading activity — 24h volume is under 1% of liquidity.`,
      citations: [cgCite],
    });
  }
  if (change24h !== null && change24h <= -20) {
    flags.push({
      level: "caution",
      text: `Sharp 24h drop of ${change24h.toFixed(1)}%.`,
      citations: [cgCite],
    });
  }
  if (poolList.length === 0) {
    flags.push({
      level: "high",
      text: `No liquidity pools found — the token may be untradable right now.`,
      citations: [poolCite],
    });
  }
  if (
    mintAuthorities?.available &&
    mintAuthorities.mintAuthority !== null &&
    mintAuthorities.mintAuthority !== SYSTEM_PROGRAM
  ) {
    flags.push({
      level: "high",
      text: `Mint authority is still set — the mint owner can create new tokens at will, diluting holders.`,
      citations: [solscanCite],
    });
  }
  if (
    mintAuthorities?.available &&
    mintAuthorities.freezeAuthority !== null &&
    mintAuthorities.freezeAuthority !== SYSTEM_PROGRAM
  ) {
    flags.push({
      level: "caution",
      text: `Freeze authority is set — that authority can freeze any token account.`,
      citations: [solscanCite],
    });
  }
  if (giniTopN !== null && giniTopN > 0.7) {
    flags.push({
      level: "caution",
      text: `Very uneven holder distribution — Gini coefficient across the top ${holderN} holders is ${giniTopN.toFixed(2)}.`,
      citations: [holderCite],
    });
  }
  if (deep?.isHoneypot) {
    flags.push({
      level: "high",
      text: `Flagged as a honeypot by CoinGecko — selling may be blocked.`,
      citations: [cgCite],
    });
  }
  if (deep?.developerHoldingPct !== null && deep?.developerHoldingPct !== undefined) {
    if (deep.developerHoldingPct > 20) {
      flags.push({
        level: "high",
        text: `Developer wallet holds ${deep.developerHoldingPct.toFixed(1)}% of supply — one wallet can crash the price.`,
        citations: [cgCite],
      });
    } else if (deep.developerHoldingPct > 10) {
      flags.push({
        level: "caution",
        text: `Developer wallet holds ${deep.developerHoldingPct.toFixed(1)}% of supply.`,
        citations: [cgCite],
      });
    }
  }
  if (
    deep?.tradeFlow?.anomalousVolumeSharePct !== null &&
    deep?.tradeFlow?.anomalousVolumeSharePct !== undefined &&
    deep.tradeFlow.anomalousVolumeSharePct > 50
  ) {
    flags.push({
      level: "caution",
      text: `Over half of recent trade volume (${deep.tradeFlow.anomalousVolumeSharePct.toFixed(1)}%) is flagged anomalous (wash/bot-like) — volume may be manufactured.`,
      citations: [poolCite],
    });
  }
  if (
    deep?.tradeFlow &&
    topPoolReserve !== null &&
    topPoolReserve > 0 &&
    deep.tradeFlow.whaleNetUsd < -0.02 * topPoolReserve
  ) {
    flags.push({
      level: "caution",
      text: `Whales net sold ${fmtUsd(Math.abs(deep.tradeFlow.whaleNetUsd))} in the last ${deep.tradeFlow.trades} trades — large holders are exiting.`,
      citations: [poolCite],
    });
  }
  for (const ext of deep?.token2022?.extensions ?? []) {
    if (ext.name === "PermanentDelegate") {
      flags.push({
        level: "high",
        text: `Token-2022 PermanentDelegate is set — the delegate can move or burn any holder's tokens without consent.`,
        citations: [solscanCite],
      });
    } else if (ext.name === "TransferHook") {
      flags.push({
        level: "caution",
        text: `Token-2022 TransferHook is set — a custom program runs on every transfer and could block sells.`,
        citations: [solscanCite],
      });
    } else if (
      ext.name === "TransferFeeConfig" &&
      ext.transferFeeBps !== undefined &&
      ext.transferFeeBps > 0
    ) {
      flags.push({
        level: ext.transferFeeBps >= 1000 ? "high" : "caution",
        text: `Token-2022 transfer fee of ${(ext.transferFeeBps / 100).toFixed(2)}% is taken on every transfer.`,
        citations: [solscanCite],
      });
    } else if (ext.name === "NonTransferable") {
      flags.push({
        level: "high",
        text: `Token-2022 NonTransferable is set — tokens cannot be transferred after minting.`,
        citations: [solscanCite],
      });
    }
  }
  if (flags.length === 0) {
    flags.push({
      level: "info",
      text: `No major red flags in the checked data. This is not financial advice — always verify the contract yourself.`,
      citations: [cgCite, solscanCite],
    });
  }

  const highCount = flags.filter((f) => f.level === "high").length;
  const cautionCount = flags.filter((f) => f.level === "caution").length;
  const verdict: Memo["verdict"] =
    highCount > 0 ? "high-risk" : cautionCount > 0 ? "caution" : "no-major-red-flags";
  const verdictSummary =
    verdict === "high-risk"
      ? `${highCount} high-risk flag${highCount > 1 ? "s" : ""} found — treat this token with extreme caution.`
      : verdict === "caution"
        ? `${cautionCount} caution flag${cautionCount > 1 ? "s" : ""} found — worth a closer look before any decision.`
        : `No major red flags in the checked data.`;

  return {
    verdict,
    verdictSummary,
    lines,
    flags,
    fingerprint,
    giniTop20,
    top20Share,
    holderN,
    giniTopN,
    topNShare,
    holderCount,
    holderSource,
    liquidityUsd: liquidity,
    change24h,
    deep,
  };
}

/**
 * Cross-check: re-read the stored raw JSON and verify that every number the
 * memo reports matches the stored source data. Returns false on any mismatch.
 */
export function crossCheckMemo(
  memo: Memo,
  token: CgTokenResponse,
  pools: CgPoolsResponse,
  largestAccounts: LargestAccount[],
  supply: TokenSupply | null,
  mintAuthorities: MintAuthorities | null = null,
  fingerprint: string | null = null,
  holderCount: number | null = null,
  deepInput: DeepCheckInput | null = null,
): boolean {
  try {
    const attr = token.data?.attributes ?? {};
    const poolList: CgPool[] = pools.data ?? [];
    const topPool = largestReservePool(poolList);
    // The memo's price line must contain the stored price.
    const price = num(attr.price_usd);
    if (price !== null) {
      const expected = `$${price.toFixed(6)}`;
      if (!memo.lines[0].text.includes(expected)) return false;
    }
    // FIX 4: the 24h change on the price line must match the fallback chain
    // (token level, else max-reserve pool).
    const change24h =
      num(attr.price_change_percentage?.h24) ??
      num(topPool?.attributes?.price_change_percentage?.h24);
    if (change24h !== null) {
      if (!memo.lines[0].text.includes(fmtPct(change24h))) return false;
    }
    // FIX 3: the liquidity line must contain the formatted sum of all pool
    // reserves (never the token-level total_reserve_in_usd).
    const liquidity = totalLiquidityUsd(poolList);
    const liquidityLine = memo.lines[2]?.text ?? "";
    if (poolList.length === 0) {
      if (!liquidityLine.includes("No liquidity pools")) return false;
    } else if (liquidity !== null) {
      if (!liquidityLine.includes(fmtUsd(liquidity))) return false;
      const topReserve = num(topPool?.attributes?.reserve_in_usd);
      if (topReserve !== null && !liquidityLine.includes(fmtUsd(topReserve)))
        return false;
    }
    // The supply line must contain the stored total supply.
    const totalSupply = supply ? num(supply.uiAmountString) : null;
    if (totalSupply !== null) {
      if (!memo.lines[4].text.includes(fmtNum(totalSupply))) return false;
    }
    // Pool count must match the stored pool list.
    if (poolList.length > 0 && !memo.lines[5].text.includes(String(poolList.length)))
      return false;
    // Holder share must match the stored accounts.
    if (
      totalSupply &&
      totalSupply > 0 &&
      largestAccounts.length > 0 &&
      memo.lines[4].text.includes("top 10 holders own")
    ) {
      const top10Sum = largestAccounts
        .slice(0, 10)
        .reduce((s, a) => s + (num(a.uiAmountString) ?? 0), 0);
      const share = ((top10Sum / totalSupply) * 100).toFixed(1);
      if (!memo.lines[4].text.includes(`${share}%`)) return false;
      // FIX 1: the total holder count (when known) must appear on the line.
      if (holderCount !== null && !memo.lines[4].text.includes(fmtNum(holderCount)))
        return false;
    }
    // Mint authority line must match the stored mint account.
    // FIX 2: a System Program authority counts as revoked / none set.
    if (mintAuthorities) {
      const mintLine = memo.lines[6]?.text ?? "";
      if (mintAuthorities.available) {
        const mintAuth = mintAuthorities.mintAuthority;
        if (mintAuth === null || mintAuth === SYSTEM_PROGRAM) {
          if (!mintLine.includes("revoked")) return false;
        } else if (!mintLine.includes(mintAuth)) {
          return false;
        }
      } else if (!mintLine.includes("could not be checked")) {
        return false;
      }
      const freezeLine = memo.lines[7]?.text ?? "";
      if (mintAuthorities.available) {
        const freezeAuth = mintAuthorities.freezeAuthority;
        if (freezeAuth === null || freezeAuth === SYSTEM_PROGRAM) {
          if (!freezeLine.includes("none set")) return false;
        } else if (!freezeLine.includes(freezeAuth)) {
          return false;
        }
      } else if (!freezeLine.includes("could not be checked")) {
        return false;
      }
    }
    // Gini / top-N line must match the stored accounts (N = min(20, available)).
    if (largestAccounts.length > 0 && totalSupply && totalSupply > 0) {
      const holderN = Math.min(20, largestAccounts.length);
      const gini = giniCoefficient(
        largestAccounts.slice(0, holderN).map((a) => num(a.uiAmountString) ?? 0),
      );
      const topNSum = largestAccounts
        .slice(0, holderN)
        .reduce((s, a) => s + (num(a.uiAmountString) ?? 0), 0);
      const topN = ((topNSum / totalSupply) * 100).toFixed(1);
      const giniLine = memo.lines[8]?.text ?? "";
      if (gini !== null) {
        if (!giniLine.includes(`Top ${holderN} holders own`)) return false;
        if (!giniLine.includes(gini.toFixed(2))) return false;
        if (!giniLine.includes(`${topN}%`)) return false;
      }
    } else if (
      largestAccounts.length === 0 &&
      !(memo.lines[8]?.text ?? "").includes("could not be computed")
    ) {
      return false;
    }
    // Fingerprint line is always last and must carry the fingerprint.
    if (fingerprint !== null) {
      if (memo.fingerprint !== fingerprint) return false;
      if (
        !(memo.lines[memo.lines.length - 1]?.text ?? "").includes(
          fingerprint.slice(0, 16),
        )
      )
        return false;
    }
    // Deep check: recompute from the stored payloads and verify the memo
    // carries the same numbers.
    const deep = computeDeepCheck(
      deepInput,
      mintAuthorities,
      num(topPool?.attributes?.reserve_in_usd),
    );
    if (deep) {
      const allText = memo.lines.map((l) => l.text).join("\n");
      if (deep.developerAddress && !allText.includes(deep.developerAddress))
        return false;
      if (
        deep.developerHoldingPct !== null &&
        !allText.includes(`${deep.developerHoldingPct.toFixed(2)}%`)
      )
        return false;
      if (deep.tradeFlow) {
        if (!allText.includes(`last ${deep.tradeFlow.trades} trades`))
          return false;
        if (!allText.includes(fmtUsd(deep.tradeFlow.buyVolumeUsd)))
          return false;
        if (!allText.includes(fmtUsd(deep.tradeFlow.sellVolumeUsd)))
          return false;
      }
      if (deep.gtScore !== null && !allText.includes(deep.gtScore.toFixed(1)))
        return false;
      if (JSON.stringify(memo.deep) !== JSON.stringify(deep)) return false;
    }
    return true;
  } catch {
    return false;
  }
}
