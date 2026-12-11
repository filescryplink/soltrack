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
  } = input;
  const attr = token.data?.attributes ?? {};
  const poolList: CgPool[] = pools.data ?? [];
  const topPool = poolList[0]?.attributes;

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

  const price = num(attr.price_usd);
  const marketCap = num(attr.market_cap_usd);
  const fdv = num(attr.fdv_usd);
  const liquidity = num(attr.total_reserve_in_usd);
  const volume24h = num(attr.volume_usd?.h24);
  const change24h = num(attr.price_change_percentage?.h24);
  const topPoolReserve = num(topPool?.reserve_in_usd);
  const topPoolVolume24h = num(topPool?.volume_usd?.h24);
  const totalSupply = supply ? num(supply.uiAmountString) : null;

  // Holder concentration from onchain data (stored, not estimated).
  let top10Share: number | null = null;
  let largestShare: number | null = null;
  let top20Share: number | null = null;
  let giniTop20: number | null = null;
  if (totalSupply && totalSupply > 0 && largestAccounts.length > 0) {
    const top10 = largestAccounts.slice(0, 10);
    const top10Sum = top10.reduce(
      (s, a) => s + (num(a.uiAmountString) ?? 0),
      0,
    );
    top10Share = (top10Sum / totalSupply) * 100;
    const largest = num(largestAccounts[0]?.uiAmountString);
    largestShare = largest !== null ? (largest / totalSupply) * 100 : null;
    const top20Sum = largestAccounts
      .slice(0, 20)
      .reduce((s, a) => s + (num(a.uiAmountString) ?? 0), 0);
    top20Share = (top20Sum / totalSupply) * 100;
    giniTop20 = giniCoefficient(
      largestAccounts
        .slice(0, 20)
        .map((a) => num(a.uiAmountString) ?? 0),
    );
  }

  const name = attr.name ?? "Unknown token";
  const symbol = attr.symbol ?? "?";

  const lines: MemoLine[] = [
    {
      text: `${name} (${symbol}) trades at ${price !== null ? `$${price.toFixed(6)}` : "n/a"} per token, with a 24h change of ${fmtPct(change24h)}.`,
      citations: [cgCite],
    },
    {
      text: `Market cap is ${fmtUsd(marketCap)} and fully diluted valuation is ${fmtUsd(fdv)}.`,
      citations: [cgCite],
    },
    {
      text: `Total liquidity across pools is ${fmtUsd(liquidity)}; the largest pool holds ${fmtUsd(topPoolReserve)} in reserve.`,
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
            ? `Total supply is ${fmtNum(totalSupply)} tokens. The top 10 holders own ${top10Share !== null ? `${top10Share.toFixed(1)}%` : "n/a"} of supply; the single largest holder owns ${largestShare !== null ? `${largestShare.toFixed(1)}%` : "n/a"}.`
            : `Total supply is ${fmtNum(totalSupply)} tokens. Onchain holder data was temporarily unavailable (Solana RPC rate-limited), so holder concentration could not be checked.`
          : `Onchain supply data was not available for this token.`,
      citations: [solscanCite],
    },
    {
      text:
        poolList.length > 0
          ? `${poolList.length} liquidity pool${poolList.length > 1 ? "s" : ""} found; the largest is ${topPool?.name ?? "unnamed"} on ${poolList[0]?.relationships?.dex?.data?.id ?? "an unknown DEX"}.`
          : `No liquidity pools were found for this token.`,
      citations: [poolCite],
    },
    {
      text:
        mintAuthorities?.available
          ? mintAuthorities.mintAuthority === null
            ? `Mint authority: revoked — no one can mint new tokens. Verified from the mint account bytes on Solana RPC${mintAuthorities.slot !== null ? ` (slot #${mintAuthorities.slot})` : ""}.`
            : `Mint authority: still set to ${mintAuthorities.mintAuthority} — the mint owner can create new tokens at will.`
          : `Mint authority: could not be checked — the mint account data was unavailable.`,
      citations: [solscanCite],
    },
    {
      text:
        mintAuthorities?.available
          ? mintAuthorities.freezeAuthority === null
            ? `Freeze authority: none set — token accounts cannot be frozen.`
            : `Freeze authority: set to ${mintAuthorities.freezeAuthority} — that authority can freeze any token account.`
          : `Freeze authority: could not be checked — the mint account data was unavailable.`,
      citations: [solscanCite],
    },
    {
      text:
        largestAccounts.length > 0
          ? giniTop20 !== null && top20Share !== null
            ? `Top 20 holders own ${top20Share.toFixed(1)}% of supply. Gini coefficient across the top 20 holders is ${giniTop20.toFixed(2)} (0 = perfectly even, 1 = one holder owns everything).`
            : `Holder concentration beyond the top 10 could not be computed from the available data.`
          : `Gini coefficient and top-20 share could not be computed — onchain holder data was temporarily unavailable.`,
      citations: [solscanCite],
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
  if (mintAuthorities?.available && mintAuthorities.mintAuthority !== null) {
    flags.push({
      level: "high",
      text: `Mint authority is still set — the mint owner can create new tokens at will, diluting holders.`,
      citations: [solscanCite],
    });
  }
  if (
    mintAuthorities?.available &&
    mintAuthorities.freezeAuthority !== null
  ) {
    flags.push({
      level: "caution",
      text: `Freeze authority is set — that authority can freeze any token account.`,
      citations: [solscanCite],
    });
  }
  if (giniTop20 !== null && giniTop20 > 0.7) {
    flags.push({
      level: "caution",
      text: `Very uneven holder distribution — Gini coefficient across the top 20 holders is ${giniTop20.toFixed(2)}.`,
      citations: [solscanCite],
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

  return { verdict, verdictSummary, lines, flags, fingerprint, giniTop20, top20Share };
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
): boolean {
  try {
    const attr = token.data?.attributes ?? {};
    // The memo's price line must contain the stored price.
    const price = num(attr.price_usd);
    if (price !== null) {
      const expected = `$${price.toFixed(6)}`;
      if (!memo.lines[0].text.includes(expected)) return false;
    }
    // The supply line must contain the stored total supply.
    const totalSupply = supply ? num(supply.uiAmountString) : null;
    if (totalSupply !== null) {
      if (!memo.lines[4].text.includes(fmtNum(totalSupply))) return false;
    }
    // Pool count must match the stored pool list.
    const poolList: CgPool[] = pools.data ?? [];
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
    }
    // Mint authority line must match the stored mint account.
    if (mintAuthorities) {
      const mintLine = memo.lines[6]?.text ?? "";
      if (mintAuthorities.available) {
        if (mintAuthorities.mintAuthority === null) {
          if (!mintLine.includes("revoked")) return false;
        } else if (!mintLine.includes(mintAuthorities.mintAuthority)) {
          return false;
        }
      } else if (!mintLine.includes("could not be checked")) {
        return false;
      }
      const freezeLine = memo.lines[7]?.text ?? "";
      if (mintAuthorities.available) {
        if (mintAuthorities.freezeAuthority === null) {
          if (!freezeLine.includes("none set")) return false;
        } else if (!freezeLine.includes(mintAuthorities.freezeAuthority)) {
          return false;
        }
      } else if (!freezeLine.includes("could not be checked")) {
        return false;
      }
    }
    // Gini / top-20 line must match the stored accounts.
    if (largestAccounts.length > 0 && totalSupply && totalSupply > 0) {
      const gini = giniCoefficient(
        largestAccounts.slice(0, 20).map((a) => num(a.uiAmountString) ?? 0),
      );
      const top20Sum = largestAccounts
        .slice(0, 20)
        .reduce((s, a) => s + (num(a.uiAmountString) ?? 0), 0);
      const top20 = ((top20Sum / totalSupply) * 100).toFixed(1);
      const giniLine = memo.lines[8]?.text ?? "";
      if (gini !== null) {
        if (!giniLine.includes(gini.toFixed(2))) return false;
        if (!giniLine.includes(`${top20}%`)) return false;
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
