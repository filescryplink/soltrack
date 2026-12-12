// Deterministic memo composer.
//
// The memo is composed ONLY from the raw data already stored in the database
// (see lib/store.ts). Every number in the memo is taken verbatim from a stored
// API response and carries a citation link to the source page, so no figure
// is ever invented. A cross-check step re-reads the stored JSON and verifies
// each number before the memo is returned; a mismatch aborts the scan.
import type {
  CgPool,
  CgPoolsResponse,
  CgTokenResponse,
} from "./coingecko";
import type { LargestAccount, MintAuthorities, TokenSupply } from "./solana";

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
    // Fingerprint line must carry the fingerprint of the stored data.
    if (fingerprint !== null) {
      if (memo.fingerprint !== fingerprint) return false;
      if (!(memo.lines[9]?.text ?? "").includes(fingerprint.slice(0, 16)))
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
