"use client";

import { useEffect, useRef, useState } from "react";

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

interface DeepCheck {
  developerAddress: string | null;
  developerHoldingPct: number | null;
  isHoneypot: boolean | null;
  gtScore: number | null;
  tradeFlow: {
    trades: number;
    uniqueWallets: number;
    buyCount: number;
    sellCount: number;
    buyVolumeUsd: number;
    sellVolumeUsd: number;
    whaleThresholdUsd: number;
    whaleNetUsd: number;
    anomalousCount: number;
    anomalousVolumeSharePct: number | null;
    largestBuyUsd: number | null;
    largestSellUsd: number | null;
  } | null;
  holderTrend: {
    days: number;
    fromCount: number;
    toCount: number;
    changePct: number | null;
  } | null;
  token2022: {
    isToken2022: boolean;
    extensions: { type: number; name: string; transferFeeBps?: number }[];
  } | null;
}

interface Memo {
  verdict: "high-risk" | "caution" | "no-major-red-flags";
  verdictSummary: string;
  lines: MemoLine[];
  flags: RiskFlag[];
  fingerprint: string | null;
  giniTop20: number | null;
  top20Share: number | null;
  deep?: DeepCheck | null;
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
  createdAt: string;
  source: "live" | "cache" | "history";
  /** Private scans are excluded from the public history list. */
  isPrivate?: boolean;
  cacheAgeSec: number;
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

interface HistoryItem {
  id: number;
  tokenAddress: string;
  createdAt: string;
  symbol: string | null;
  name: string | null;
  verdict: string | null;
}

/** History page size; "Load more" fetches the next page by cursor. */
const PAGE_SIZE = 20;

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

function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtAge(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}

function verdictLabel(v: string | null | undefined): string {
  if (v === "high-risk") return "High risk";
  if (v === "caution") return "Caution";
  if (v === "no-major-red-flags") return "No major red flags";
  return "Scanned";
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

function HamburgerIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7h16M4 12h16M4 17h16"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 5v14M5 12h14"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 19V5m0 0-6 6m6-6 6 6"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" strokeWidth="2" />
      <path
        d="M8 11V8a4 4 0 0 1 8 0v3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Solana logo: three slanted bars in the Solana purple-to-green gradient. */
function SolanaLogo({ size = 56 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label="Solana"
    >
      <defs>
        <linearGradient id="solana-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#9945FF" />
          <stop offset="35%" stopColor="#8752F3" />
          <stop offset="60%" stopColor="#5497D5" />
          <stop offset="82%" stopColor="#28E0B9" />
          <stop offset="100%" stopColor="#19FB9B" />
        </linearGradient>
      </defs>
      <g fill="url(#solana-gradient)">
        <polygon points="6,3 21,3 18,7 3,7" />
        <polygon points="3,10 18,10 21,14 6,14" />
        <polygon points="6,17 21,17 18,21 3,21" />
      </g>
    </svg>
  );
}

export default function Home() {
  // Sidebar starts closed on first visit (all screen sizes); the hamburger
  // in the topbar opens it.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [privateHistoryHasMore, setPrivateHistoryHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [input, setInput] = useState("");
  // Private mode: the scan is stored but kept out of the public history,
  // protected by a user-chosen password (kept in memory only, never saved
  // in the browser). Turning it on opens a popup with a notice + password.
  const [privateMode, setPrivateMode] = useState(false);
  const [privatePassword, setPrivatePassword] = useState("");
  const [showPrivateModal, setShowPrivateModal] = useState(false);
  const [modalPassword, setModalPassword] = useState("");
  const [modalConfirm, setModalConfirm] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  // Private history: entering the password lists the private scans made
  // with it (no scan ID needed). Null list = locked.
  const [privateHistoryPassword, setPrivateHistoryPassword] = useState("");
  const [privateHistory, setPrivateHistory] = useState<HistoryItem[] | null>(
    null,
  );
  const [privateHistoryError, setPrivateHistoryError] = useState<
    string | null
  >(null);
  const [unlockedPassword, setUnlockedPassword] = useState("");
  // Password for the private scan currently on screen (for Verify).
  const [activePassword, setActivePassword] = useState("");
  const [threadAddress, setThreadAddress] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeScanId, setActiveScanId] = useState<number | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<null | {
    match: boolean;
    fingerprint: string | null;
  }>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Set when opening a scan from History: scroll to the top of the memo
  // instead of the usual scroll-to-bottom for a fresh scan.
  const scrollToTopRef = useRef(false);

  // History is fetched once on load, then kept in sync locally after each
  // scan — no polling.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/diligence?history=1&limit=${PAGE_SIZE}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "History failed");
        if (!cancelled) {
          const scans = data.scans as HistoryItem[];
          setHistory(scans);
          setHistoryHasMore(scans.length === PAGE_SIZE);
        }
      })
      .catch(() => {
        if (!cancelled) setHistoryError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (scrollToTopRef.current) {
      el.scrollTop = 0;
      if (result) scrollToTopRef.current = false;
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [threadAddress, loading, result, error]);

  function closeSidebarOnMobile() {
    if (window.matchMedia("(max-width: 860px)").matches) {
      setSidebarOpen(false);
    }
  }

  function rememberInHistory(r: ScanResult) {
    const item: HistoryItem = {
      id: r.scanId,
      tokenAddress: r.tokenAddress,
      createdAt: r.createdAt,
      symbol: r.token?.symbol ?? null,
      name: r.token?.name ?? null,
      verdict: r.memo.verdict,
    };
    // One entry per token: the newest check replaces older ones.
    setHistory((prev) => [
      item,
      ...prev.filter(
        (h) => h.id !== item.id && h.tokenAddress !== item.tokenAddress,
      ),
    ]);
  }

  async function loadMoreHistory() {
    const last = history[history.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/diligence?history=1&limit=${PAGE_SIZE}&before=${last.id}`,
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "History failed");
      const scans = data.scans as HistoryItem[];
      setHistory((prev) => [
        ...prev,
        ...scans.filter((s) => !prev.some((h) => h.id === s.id)),
      ]);
      setHistoryHasMore(scans.length === PAGE_SIZE);
    } catch {
      setHistoryError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  async function loadMorePrivateHistory() {
    if (!privateHistory || loadingMore) return;
    const last = privateHistory[privateHistory.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const res = await fetch("/api/diligence/private-history", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: unlockedPassword, before: last.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not load history");
      const scans = data.scans as HistoryItem[];
      setPrivateHistory((prev) =>
        prev
          ? [...prev, ...scans.filter((s) => !prev.some((h) => h.id === s.id))]
          : prev,
      );
      setPrivateHistoryHasMore(scans.length === PAGE_SIZE);
    } catch (e) {
      setPrivateHistoryError(
        e instanceof Error ? e.message : "Could not load history",
      );
    } finally {
      setLoadingMore(false);
    }
  }

  async function analyze(addr: string, force = false) {
    const trimmed = addr.trim();
    if (!trimmed) return;
    // One request at a time: sending a new scan cancels the previous one.
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setThreadAddress(trimmed);
    setLoading(true);
    setError(null);
    setResult(null);
    setVerifyResult(null);
    try {
      const res = await fetch("/api/diligence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          address: trimmed,
          force,
          private: privateMode,
          password: privateMode ? privatePassword : undefined,
        }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Scan failed");
      const r = data as ScanResult;
      setResult(r);
      setActiveScanId(r.scanId);
      setActivePassword(r.isPrivate ? privatePassword : "");
      // Private scans never enter the (public) history sidebar. If the
      // private history is unlocked with the same password, show it there.
      if (!r.isPrivate) {
        rememberInHistory(r);
      } else if (privateHistory !== null && unlockedPassword === privatePassword) {
        const item: HistoryItem = {
          id: r.scanId,
          tokenAddress: r.tokenAddress,
          createdAt: r.createdAt,
          symbol: r.token?.symbol ?? null,
          name: r.token?.name ?? null,
          verdict: r.memo.verdict,
        };
        setPrivateHistory((prev) =>
          prev
            ? [
                item,
                ...prev.filter(
                  (h) =>
                    h.id !== item.id && h.tokenAddress !== item.tokenAddress,
                ),
              ]
            : prev,
        );
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  async function openHistory(item: HistoryItem) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    scrollToTopRef.current = true;
    setThreadAddress(item.tokenAddress);
    setActiveScanId(item.id);
    setLoading(true);
    setError(null);
    setResult(null);
    setVerifyResult(null);
    closeSidebarOnMobile();
    try {
      // Stored scan only — the server makes no CoinGecko/Solana calls.
      const res = await fetch(`/api/diligence?scanId=${item.id}&view=full`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not load scan");
      setResult(data as ScanResult);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Could not load scan");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  function togglePrivate() {
    if (privateMode) {
      setPrivateMode(false);
      setPrivatePassword("");
      return;
    }
    setModalPassword("");
    setModalConfirm("");
    setModalError(null);
    setShowPrivateModal(true);
  }

  function enablePrivate() {
    if (modalPassword.length < 8) {
      setModalError("Password must be at least 8 characters.");
      return;
    }
    if (modalPassword !== modalConfirm) {
      setModalError("Passwords do not match.");
      return;
    }
    setPrivatePassword(modalPassword);
    setPrivateMode(true);
    setShowPrivateModal(false);
    setModalPassword("");
    setModalConfirm("");
    setModalError(null);
    inputRef.current?.focus();
  }

  async function unlockPrivateHistory() {
    if (!privateHistoryPassword) {
      setPrivateHistoryError("Enter your private-scan password.");
      return;
    }
    setPrivateHistoryError(null);
    try {
      const res = await fetch("/api/diligence/private-history", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: privateHistoryPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not load history");
      const scans = data.scans as HistoryItem[];
      setPrivateHistory(scans);
      setPrivateHistoryHasMore(scans.length === PAGE_SIZE);
      setUnlockedPassword(privateHistoryPassword);
      setPrivateHistoryPassword("");
    } catch (e) {
      setPrivateHistoryError(
        e instanceof Error ? e.message : "Could not load history",
      );
    }
  }

  function lockPrivateHistory() {
    setPrivateHistory(null);
    setUnlockedPassword("");
    setPrivateHistoryError(null);
  }

  async function openPrivateHistoryItem(item: HistoryItem) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    scrollToTopRef.current = true;
    setThreadAddress(item.tokenAddress);
    setActiveScanId(item.id);
    setLoading(true);
    setError(null);
    setResult(null);
    setVerifyResult(null);
    closeSidebarOnMobile();
    try {
      const res = await fetch(`/api/diligence?scanId=${item.id}&view=full`, {
        headers: { "x-scan-password": unlockedPassword },
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not load scan");
      setResult(data as ScanResult);
      setActivePassword(unlockedPassword);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Could not load scan");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  function newScan() {
    abortRef.current?.abort();
    abortRef.current = null;
    setThreadAddress(null);
    setResult(null);
    setError(null);
    setVerifyResult(null);
    setActiveScanId(null);
    setLoading(false);
    setInput("");
    closeSidebarOnMobile();
    inputRef.current?.focus();
  }

  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  }

  async function verify(scanId: number) {
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch(`/api/diligence?scanId=${scanId}`, {
        headers: activePassword
          ? { "x-scan-password": activePassword }
          : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Verify failed");
      setVerifyResult({ match: data.match, fingerprint: data.fingerprint });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verify failed");
    } finally {
      setVerifying(false);
    }
  }

  const t = result?.token;
  const change24h =
    result?.change24h !== undefined && result?.change24h !== null
      ? result.change24h
      : t?.price_change_percentage?.h24
        ? Number(t.price_change_percentage.h24)
        : null;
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

  const hasThread = threadAddress !== null;

  return (
    <div className={`shell ${sidebarOpen ? "sidebar-open" : "sidebar-closed"}`}>
      <aside className="sidebar" aria-label="Scan history">
        <div className="sidebar-top">
          <div className="brand">
            <span className="logo" aria-hidden="true">S</span>
            <span className="brand-name">SolTrack</span>
          </div>
          <button type="button" className="new-scan" onClick={newScan}>
            <PlusIcon /> New scan
          </button>
        </div>

        {privateHistory === null ? (
          <>
            <p className="history-label">History</p>
            <nav className="history-list">
              {history.length === 0 && !historyError && (
                <p className="history-empty">
                  No scans yet. Paste a token address to run your first check.
                </p>
              )}
              {historyError && (
                <p className="history-empty">History could not be loaded.</p>
              )}
              {history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`history-item ${item.id === activeScanId ? "active" : ""}`}
                  onClick={() => openHistory(item)}
                  title={`${item.name ?? ""} ${item.tokenAddress}`}
                >
                  <span className="history-main">
                    <span className="history-title">
                      {item.symbol ?? item.name ?? shortAddr(item.tokenAddress)}
                      {item.name &&
                      item.symbol &&
                      item.name.toLowerCase() !== item.symbol.toLowerCase() ? (
                        <span className="history-name"> · {item.name}</span>
                      ) : null}
                    </span>
                    <span className="history-sub">
                      {shortAddr(item.tokenAddress)} · {fmtDateTime(item.createdAt)}
                    </span>
                  </span>
                  <span
                    className={`verdict-dot dot-${item.verdict ?? "none"}`}
                    title={verdictLabel(item.verdict)}
                    aria-label={verdictLabel(item.verdict)}
                  />
                </button>
              ))}
              {historyHasMore && (
                <button
                  type="button"
                  className="load-more-btn"
                  disabled={loadingMore}
                  onClick={loadMoreHistory}
                >
                  {loadingMore ? "Loading…" : "Load more"}
                </button>
              )}
            </nav>
          </>
        ) : (
          <>
            {/* Private history unlocked: it replaces the public history. */}
            <p className="history-label history-label-private">
              <LockIcon /> Private history
            </p>
            <nav className="history-list">
              {privateHistory.length === 0 && (
                <p className="history-empty">
                  No private scans with this password yet. Turn on Private
                  in the composer and run a scan.
                </p>
              )}
              {privateHistory.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`history-item ${item.id === activeScanId ? "active" : ""}`}
                  onClick={() => openPrivateHistoryItem(item)}
                  title={`${item.name ?? ""} ${item.tokenAddress}`}
                >
                  <span className="history-main">
                    <span className="history-title">
                      {item.symbol ?? item.name ?? shortAddr(item.tokenAddress)}
                      {item.name &&
                      item.symbol &&
                      item.name.toLowerCase() !== item.symbol.toLowerCase() ? (
                        <span className="history-name"> · {item.name}</span>
                      ) : null}
                    </span>
                    <span className="history-sub">
                      {shortAddr(item.tokenAddress)} · {fmtDateTime(item.createdAt)}
                    </span>
                  </span>
                  <span
                    className={`verdict-dot dot-${item.verdict ?? "none"}`}
                    title={verdictLabel(item.verdict)}
                    aria-label={verdictLabel(item.verdict)}
                  />
                </button>
              ))}
              {privateHistoryHasMore && (
                <button
                  type="button"
                  className="load-more-btn"
                  disabled={loadingMore}
                  onClick={loadMorePrivateHistory}
                >
                  {loadingMore ? "Loading…" : "Load more"}
                </button>
              )}
            </nav>
            <button
              type="button"
              className="reopen-btn lock-btn"
              onClick={lockPrivateHistory}
            >
              Lock private history
            </button>
          </>
        )}

        <div className="sidebar-footer">
          {privateHistory === null && (
            <div className="reopen-private">
              <p className="reopen-label">
                <LockIcon /> Private history
              </p>
              <form
                className="reopen-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  unlockPrivateHistory();
                }}
              >
                <input
                  type="password"
                  value={privateHistoryPassword}
                  onChange={(e) => setPrivateHistoryPassword(e.target.value)}
                  placeholder="Password"
                  autoComplete="off"
                  aria-label="Private history password"
                />
                <button type="submit" className="reopen-btn">
                  View private history
                </button>
                {privateHistoryError && (
                  <p className="reopen-error">{privateHistoryError}</p>
                )}
              </form>
            </div>
          )}
          <p>
            Long Tail hackathon · AI Agents track.
            <br />
            Market data: CoinGecko API. Onchain data: Solana RPC.
          </p>
        </div>
      </aside>

      {sidebarOpen && (
        <button
          type="button"
          className="scrim"
          aria-hidden="true"
          tabIndex={-1}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className="main">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn"
            aria-label={sidebarOpen ? "Close sidebar" : "Open sidebar"}
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen((o) => !o)}
          >
            <HamburgerIcon />
          </button>
          <span className="topbar-title">
            SolTrack <span className="badge">AI Agents · Long Tail</span>
          </span>
          <button type="button" className="icon-btn" aria-label="New scan" onClick={newScan}>
            <PlusIcon />
          </button>
        </header>

        <div className="messages" ref={scrollRef}>
          {!hasThread && (
            <div className="empty">
              <SolanaLogo size={56} />
              <h1>What token should I check?</h1>
              <p>
                Paste a Solana token address. SolTrack pulls live CoinGecko
                market data and onchain holder data, then writes a short memo
                where every number links to its source.
              </p>
              <div className="examples">
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    className="chip"
                    onClick={() => analyze(ex.address)}
                  >
                    Check {ex.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {hasThread && (
            <div className="thread">
              <div className="msg msg-user">
                <div className="bubble bubble-user">{threadAddress}</div>
              </div>

              {loading && (
                <div className="msg msg-assistant">
                  <div className="assistant-body">
                    <p className="loading">
                      <span className="pulse-dot" aria-hidden="true" />
                      Fetching CoinGecko market data and Solana onchain data…
                    </p>
                  </div>
                </div>
              )}

              {error && !loading && (
                <div className="msg msg-assistant">
                  <div className="assistant-body">
                    <p className="error">{error}</p>
                  </div>
                </div>
              )}

              {result && t && !loading && (
                <div className="msg msg-assistant">
                  <div className="assistant-body report">
                    {result.isPrivate && (
                      <div className="cache-banner">
                        <span>
                          Private scan — not shown in the public history.
                          Enter your password under Private history in the
                          sidebar to see it again.
                        </span>
                      </div>
                    )}
                    {result.source !== "live" && (
                      <div className="cache-banner">
                        <span>
                          {result.source === "cache"
                            ? `Cached result — scanned ${fmtDateTime(result.createdAt)} (${fmtAge(result.cacheAgeSec)} ago). Data is as of that scan, not live.`
                            : `Saved scan from ${fmtDateTime(result.createdAt)} — shown from stored data, no new API calls.`}
                        </span>
                        <button
                          type="button"
                          className="rescan-btn"
                          onClick={() => analyze(result.tokenAddress, true)}
                        >
                          Rescan live
                        </button>
                      </div>
                    )}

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
                      · Scan #{result.scanId} · {fmtDateTime(result.createdAt)} ·
                      raw data stored, memo verified against stored data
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

                    <div className={`verdict verdict-${result.memo.verdict}`}>
                      <strong>{verdictLabel(result.memo.verdict)}</strong>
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

                    {result.memo.deep && (
                      <>
                        <h3>Deep check</h3>
                        <div className="stats">
                          <div className="stat">
                            <span>Developer holding</span>
                            <strong>
                              {result.memo.deep.developerHoldingPct !== null
                                ? `${result.memo.deep.developerHoldingPct.toFixed(2)}%`
                                : "n/a"}
                            </strong>
                          </div>
                          <div className="stat">
                            <span>Honeypot</span>
                            <strong>
                              {result.memo.deep.isHoneypot === null
                                ? "n/a"
                                : result.memo.deep.isHoneypot
                                  ? "Flagged"
                                  : "Not flagged"}
                            </strong>
                          </div>
                          <div className="stat">
                            <span>GT Score</span>
                            <strong>
                              {result.memo.deep.gtScore !== null
                                ? `${result.memo.deep.gtScore.toFixed(1)}/100`
                                : "n/a"}
                            </strong>
                          </div>
                          {result.memo.deep.tradeFlow && (
                            <>
                              <div className="stat">
                                <span>
                                  Buy / sell volume (last{" "}
                                  {result.memo.deep.tradeFlow.trades} trades)
                                </span>
                                <strong>
                                  {fmtUsd(
                                    String(result.memo.deep.tradeFlow.buyVolumeUsd),
                                  )}{" "}
                                  /{" "}
                                  {fmtUsd(
                                    String(result.memo.deep.tradeFlow.sellVolumeUsd),
                                  )}
                                </strong>
                              </div>
                              <div className="stat">
                                <span>Whale net flow</span>
                                <strong>
                                  {result.memo.deep.tradeFlow.whaleNetUsd >= 0
                                    ? "+"
                                    : "−"}
                                  {fmtUsd(
                                    String(
                                      Math.abs(
                                        result.memo.deep.tradeFlow.whaleNetUsd,
                                      ),
                                    ),
                                  )}
                                </strong>
                              </div>
                              <div className="stat">
                                <span>Anomalous volume</span>
                                <strong>
                                  {result.memo.deep.tradeFlow
                                    .anomalousVolumeSharePct !== null
                                    ? `${result.memo.deep.tradeFlow.anomalousVolumeSharePct.toFixed(1)}%`
                                    : "n/a"}
                                </strong>
                              </div>
                            </>
                          )}
                          {result.memo.deep.holderTrend && (
                            <div className="stat">
                              <span>
                                Holders ({result.memo.deep.holderTrend.days}{" "}
                                snapshots)
                              </span>
                              <strong>
                                {result.memo.deep.holderTrend.changePct !== null
                                  ? `${result.memo.deep.holderTrend.changePct >= 0 ? "+" : ""}${result.memo.deep.holderTrend.changePct.toFixed(2)}%`
                                  : "n/a"}
                              </strong>
                            </div>
                          )}
                          {result.memo.deep.token2022 && (
                            <div className="stat">
                              <span>Token standard</span>
                              <strong>
                                {result.memo.deep.token2022.isToken2022
                                  ? result.memo.deep.token2022.extensions.length >
                                    0
                                    ? `Token-2022 (${result.memo.deep.token2022.extensions.map((e) => e.name).join(", ")})`
                                    : "Token-2022"
                                  : "Classic SPL"}
                              </strong>
                            </div>
                          )}
                        </div>
                      </>
                    )}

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
                        <div className="table-wrap">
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
                                      {shortAddr(a.address)}
                                    </a>
                                  </td>
                                  <td>{Number(a.uiAmountString).toLocaleString("en-US")}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}

                    {result.pools.length > 0 && (
                      <>
                        <h3>Top pools</h3>
                        <div className="table-wrap">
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
                        </div>
                      </>
                    )}

                    {result.fingerprint && (
                      <>
                        <h3>Audit fingerprint</h3>
                        <p className="fingerprint">
                          <code title={result.fingerprint}>{result.fingerprint}</code>
                        </p>
                        <p className="muted">
                          SHA-256 of the raw CoinGecko + Solana data behind this
                          memo. Recompute it from the stored scan to prove no
                          number was edited after the fetch.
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
                          <p className={verifyResult.match ? "verify-ok" : "verify-bad"}>
                            {verifyResult.match
                              ? "✓ Fingerprint matches the stored raw data — this memo is verified."
                              : "✗ Fingerprint MISMATCH — the stored data does not match this memo."}
                          </p>
                        )}
                      </>
                    )}

                    <p className="disclaimer">
                      Memo generated from stored CoinGecko and Solana RPC data.
                      Not financial advice. Data: CoinGecko API, Solana RPC.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="composer-wrap">
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              if (!input.trim()) return;
              const addr = input;
              setInput("");
              analyze(addr);
            }}
          >
            <button
              type="button"
              className={`private-toggle ${privateMode ? "on" : ""}`}
              aria-pressed={privateMode}
              title={
                privateMode
                  ? "Private mode on — this scan will not appear in the public history"
                  : "Private mode off — turn on to keep this scan out of the public history"
              }
              onClick={togglePrivate}
            >
              <LockIcon />
              <span>Private</span>
            </button>
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Paste a Solana token address…"
              spellCheck={false}
              autoComplete="off"
              aria-label="Solana token address"
            />
            {loading && !input.trim() ? (
              <button
                type="button"
                className="send-btn"
                aria-label="Stop"
                onClick={stop}
              >
                <StopIcon />
              </button>
            ) : (
              <button
                type="submit"
                className="send-btn"
                aria-label="Analyze token"
                disabled={!input.trim()}
              >
                <SendIcon />
              </button>
            )}
          </form>
          <p className="composer-note">
            {privateMode
              ? "Private mode: this scan will not appear in the public history and is protected by your password."
              : "SolTrack can make mistakes. Every figure links to its CoinGecko or Solana source — check the citations before you trade."}
          </p>
        </div>
      </div>

      {showPrivateModal && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Private scan"
          onClick={() => setShowPrivateModal(false)}
        >
          <form
            className="modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              enablePrivate();
            }}
          >
            <h2>
              <LockIcon /> Private scan
            </h2>
            <p className="modal-notice">
              This scan will <strong>not</strong> appear in the public
              history. It is stored encrypted and protected by a password
              you choose. Later, entering that password under Private
              history shows all your private scans made with it. If you
              forget the password, they cannot be recovered.
            </p>
            <label className="modal-field">
              <span>Password</span>
              <input
                type="password"
                value={modalPassword}
                onChange={(e) => setModalPassword(e.target.value)}
                placeholder="At least 8 characters"
                autoComplete="new-password"
                autoFocus
              />
            </label>
            <label className="modal-field">
              <span>Confirm password</span>
              <input
                type="password"
                value={modalConfirm}
                onChange={(e) => setModalConfirm(e.target.value)}
                placeholder="Type it again"
                autoComplete="new-password"
              />
            </label>
            {modalError && <p className="modal-error">{modalError}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="modal-cancel"
                onClick={() => setShowPrivateModal(false)}
              >
                Cancel
              </button>
              <button type="submit" className="modal-enable">
                Enable private mode
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
