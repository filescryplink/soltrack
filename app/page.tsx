"use client";

import { useState } from "react";

interface Citation {
  label: string;
  url: string;
}

interface MemoLine {
  text: string;
  citations: Citation[];
}

interface RiskFlag {
  level: "high" | "caution" | "info";
  text: string;
  citations: Citation[];
}

interface Memo {
  verdict: "high-risk" | "caution" | "no-major-red-flags";
  verdictSummary: string;
  lines: MemoLine[];
  flags: RiskFlag[];
  fingerprint: string | null;
  giniTop20: number | null;
  top20Share: number | null;
}

interface MintAuthorities {
  available: boolean;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  slot: number | null;
}

interface TokenAttrs {
  name?: string;
  symbol?: string;
  price_usd?: string;
  market_cap_usd?: string;
  fdv_usd?: string;
  total_reserve_in_usd?: string;
  volume_usd?: { h24?: string };
  price_change_percentage?: { h24?: string };
}

interface PoolAttrs {
  address?: string;
  name?: string;
  reserve_in_usd?: string;
  volume_usd?: { h24?: string };
  price_change_percentage?: { h24?: string };
}

interface ScanResult {
  scanId: number;
  tokenAddress: string;
  token: TokenAttrs | null;
  pools: { attributes?: PoolAttrs }[];
  largestAccounts: { address: string; uiAmountString: string }[];
  supply: { uiAmountString: string } | null;
  mintAuthorities: MintAuthorities | null;
  holderSource?: "solana-rpc" | "coingecko" | "none";
  holderCount?: number | null;
  /** Computed total liquidity = sum of reserve_in_usd across all pools. */
  liquidityUsd?: number | null;
  /** Computed 24h change (token level, else max-reserve pool). */
  change24h?: number | null;
  fingerprint: string | null;
  memo: Memo;
}

const EXAMPLES = [
  {
    label: "USDC",
    address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  {
    label: "BONK",
    address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  },
];

function fmtUsd(v: string | undefined): string {
  if (v === undefined || v === "") return "n/a";
  const n = Number(v);
  if (!Number.isFinite(n)) return "n/a";
  return fmtUsdNum(n);
}

function fmtUsdNum(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function Cites({ citations }: { citations: Citation[] }) {
  return (
    <span className="cites">
      {" "}
      {citations.map((c, i) => (
        <span key={i}>
          <a href={c.url} target="_blank" rel="noreferrer">
            [{c.label}]
          </a>{" "}
        </span>
      ))}
    </span>
  );
}

export default function Home() {
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<null | {
    match: boolean;
    fingerprint: string | null;
  }>(null);

  async function verify(scanId: number) {
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch(`/api/diligence?scanId=${scanId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Verify failed");
      setVerifyResult({ match: data.match, fingerprint: data.fingerprint });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verify failed");
    } finally {
      setVerifying(false);
    }
  }

  async function analyze(addr: string) {
    const trimmed = addr.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setVerifyResult(null);
    try {
      const res = await fetch("/api/diligence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Scan failed");
      setResult(data as ScanResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setLoading(false);
    }
  }

  const t = result?.token;
  // FIX 4: use the computed 24h change (token level, else max-reserve
  // pool); fall back to the raw token field only if it is absent.
  const change24h =
    result?.change24h !== undefined && result?.change24h !== null
      ? result.change24h
      : t?.price_change_percentage?.h24
        ? Number(t.price_change_percentage.h24)
        : null;
  // FIX 3: use the computed total liquidity (sum of pool reserves).
  const liquidityUsd =
    result?.liquidityUsd !== undefined && result?.liquidityUsd !== null
      ? result.liquidityUsd
      : null;
  const top10Share =
    result && result.supply
      ? (result.largestAccounts
          .slice(0, 10)
          .reduce((s, a) => s + Number(a.uiAmountString || 0), 0) /
          Number(result.supply.uiAmountString || 0)) *
        100
      : null;

  return (
    <main className="wrap">
      <header>
        <h1>
          SolTrack <span className="badge">AI Agents · Long Tail</span>
        </h1>
        <p className="tagline">
          Solana token due-diligence agent. Paste a token address — SolTrack
          pulls live CoinGecko market data and onchain holder data, then writes
          a short memo where every number links to its source.
        </p>
      </header>

      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          analyze(address);
        }}
      >
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Paste a Solana token address, e.g. DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"
          spellCheck={false}
          autoComplete="off"
        />
        <button type="submit" disabled={loading || !address.trim()}>
          {loading ? "Analyzing…" : "Analyze token"}
        </button>
      </form>

      <div className="examples">
        Try:{" "}
        {EXAMPLES.map((ex) => (
          <button
            key={ex.label}
            type="button"
            className="chip"
            disabled={loading}
            onClick={() => {
              setAddress(ex.address);
              analyze(ex.address);
            }}
          >
            {ex.label}
          </button>
        ))}
      </div>

      {error && <p className="error">{error}</p>}
      {loading && (
        <p className="loading">
          Fetching CoinGecko market data and Solana onchain data…
        </p>
      )}

      {result && t && (
        <section className="report">
          <h2>
            {t.name ?? "Unknown token"} ({t.symbol ?? "?"})
          </h2>
          <p className="addr">
            <a
              href={`https://solscan.io/token/${result.tokenAddress}`}
              target="_blank"
              rel="noreferrer"
            >
              {result.tokenAddress}
            </a>{" "}
            · Scan #{result.scanId} · raw data stored, memo verified against
            stored data
          </p>

          <div className="stats">
            <div className="stat">
              <span>Price</span>
              <strong>
                {t.price_usd ? `$${Number(t.price_usd).toFixed(6)}` : "n/a"}
              </strong>
            </div>
            <div className="stat">
              <span>24h change</span>
              <strong className={change24h !== null && change24h < 0 ? "neg" : "pos"}>
                {change24h !== null
                  ? `${change24h >= 0 ? "+" : ""}${change24h.toFixed(2)}%`
                  : "n/a"}
              </strong>
            </div>
            <div className="stat">
              <span>Market cap</span>
              <strong>{fmtUsd(t.market_cap_usd)}</strong>
            </div>
            <div className="stat">
              <span>FDV</span>
              <strong>{fmtUsd(t.fdv_usd)}</strong>
            </div>
            <div className="stat">
              <span>Liquidity</span>
              <strong>
                {liquidityUsd !== null
                  ? fmtUsdNum(liquidityUsd)
                  : fmtUsd(t.total_reserve_in_usd)}
              </strong>
            </div>
            <div className="stat">
              <span>24h volume</span>
              <strong>{fmtUsd(t.volume_usd?.h24)}</strong>
            </div>
          </div>

          <div
            className={`verdict verdict-${result.memo.verdict}`}
          >
            <strong>
              {result.memo.verdict === "high-risk"
                ? "High risk"
                : result.memo.verdict === "caution"
                  ? "Proceed with caution"
                  : "No major red flags"}
            </strong>
            <span> — {result.memo.verdictSummary}</span>
          </div>

          <h3>Memo</h3>
          <ul className="memo">
            {result.memo.lines.map((line, i) => (
              <li key={i}>
                {line.text}
                <Cites citations={line.citations} />
              </li>
            ))}
          </ul>

          <h3>Risk flags</h3>
          <ul className="flags">
            {result.memo.flags.map((flag, i) => (
              <li key={i} className={`flag-${flag.level}`}>
                {flag.text}
                <Cites citations={flag.citations} />
              </li>
            ))}
          </ul>

          {result.largestAccounts.length > 0 && (
            <>
              <h3>
                Top holders{" "}
                <span className="muted">
                  (top 10 own{" "}
                  {top10Share !== null ? `${top10Share.toFixed(1)}%` : "n/a"}{" "}
                  of supply)
                </span>
              </h3>
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Wallet</th>
                    <th>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {result.largestAccounts.slice(0, 10).map((a, i) => (
                    <tr key={a.address}>
                      <td>{i + 1}</td>
                      <td>
                        <a
                          href={`https://solscan.io/account/${a.address}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {a.address.slice(0, 6)}…{a.address.slice(-4)}
                        </a>
                      </td>
                      <td>{Number(a.uiAmountString).toLocaleString("en-US")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {result.pools.length > 0 && (
            <>
              <h3>Top pools</h3>
              <table>
                <thead>
                  <tr>
                    <th>Pool</th>
                    <th>Reserve</th>
                    <th>24h volume</th>
                  </tr>
                </thead>
                <tbody>
                  {result.pools.slice(0, 3).map((p) => (
                    <tr key={p.attributes?.address ?? ""}>
                      <td>
                        {p.attributes?.address ? (
                          <a
                            href={`https://www.geckoterminal.com/solana/pools/${p.attributes.address}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {p.attributes?.name ?? p.attributes.address.slice(0, 8)}
                          </a>
                        ) : (
                          p.attributes?.name ?? "—"
                        )}
                      </td>
                      <td>{fmtUsd(p.attributes?.reserve_in_usd)}</td>
                      <td>{fmtUsd(p.attributes?.volume_usd?.h24)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {result.fingerprint && (
            <>
              <h3>Audit fingerprint</h3>
              <p className="fingerprint">
                <code title={result.fingerprint}>{result.fingerprint}</code>
              </p>
              <p className="muted">
                SHA-256 of the raw CoinGecko + Solana data behind this memo.
                Recompute it from the stored scan to prove no number was
                edited after the fetch.
              </p>
              <button
                type="button"
                className="verify-btn"
                disabled={verifying}
                onClick={() => verify(result.scanId)}
              >
                {verifying ? "Verifying…" : "Verify fingerprint"}
              </button>
              {verifyResult && (
                <p
                  className={
                    verifyResult.match ? "verify-ok" : "verify-bad"
                  }
                >
                  {verifyResult.match
                    ? "✓ Fingerprint matches the stored raw data — this memo is verified."
                    : "✗ Fingerprint MISMATCH — the stored data does not match this memo."}
                </p>
              )}
            </>
          )}

          <p className="disclaimer">
            Memo generated from stored CoinGecko and Solana RPC data. Not
            financial advice. Data: CoinGecko API, Solana RPC.
          </p>
        </section>
      )}

      <footer>
        <p>
          Built for the Long Tail hackathon (CoinGecko API × Superteam Earn).
          Market data: CoinGecko API. Onchain data: Solana RPC.
        </p>
      </footer>
    </main>
  );
}
