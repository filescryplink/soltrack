import { NextResponse } from "next/server";
import {
  getHoldersChart,
  getPoolTrades,
  getToken,
  getTokenInfo,
  getTokenPools,
  getTopHolders,
} from "@/lib/coingecko";
import {
  getMintAuthorities,
  getTokenLargestAccounts,
  getTokenSupply,
  type LargestAccount,
} from "@/lib/solana";
import {
  getLatestScanForToken,
  getScan,
  initDb,
  listRecentScans,
  saveScan,
  saveScanMemo,
  type StoredScan,
} from "@/lib/store";
import {
  composeMemo,
  crossCheckMemo,
  largestReservePool,
  type Memo,
} from "@/lib/memo";
import { computeFingerprint, verifyFingerprint } from "@/lib/fingerprint";
import { hashPassword, passwordTag, verifyPassword } from "@/lib/password";
import { clientIp, rateLimit } from "@/lib/ratelimit";

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Repeat scans of the same token within this window return the stored scan
 * instead of calling CoinGecko/Solana again. The response is explicitly
 * labelled `source: "cache"` with the original scan time, so cached data is
 * never presented as live. Pass { force: true } to bypass.
 */
const CACHE_TTL_MS = 120_000;

/**
 * In-flight dedupe: concurrent scans of the same token share one run
 * (one set of external API calls) instead of stampeding the upstreams.
 * Per warm serverless instance; the recent-scan cache covers the rest.
 */
const inFlight = new Map<
  string,
  Promise<{ status: number; body: Record<string, unknown> }>
>();

type ResultSource = "live" | "cache" | "history";

/**
 * Error message safe to return to clients: configuration problems the
 * operator must fix (missing/invalid env keys — these contain no secret
 * values) pass through; everything else is generic so upstream response
 * details never leak.
 */
function safeErrorMessage(e: unknown, fallback: string): string {
  const msg = e instanceof Error ? e.message : "";
  if (
    msg.startsWith("DATA_ENCRYPTION_KEY") ||
    msg.includes("is not set") ||
    msg.startsWith("Stored scan payload")
  ) {
    return msg;
  }
  return fallback;
}

/** Build the API result from a stored scan row + its memo. No external calls. */
function resultFromStored(
  stored: StoredScan,
  memo: Memo,
  source: ResultSource,
): Record<string, unknown> {
  const storedToken = JSON.parse(stored.coingecko_token_json ?? "{}");
  const storedPools = JSON.parse(stored.coingecko_pools_json ?? "{}");
  const storedSolana = JSON.parse(stored.solana_json ?? "{}");
  const ageMs = Date.now() - Date.parse(stored.created_at);
  return {
    scanId: stored.id,
    tokenAddress: stored.token_address,
    createdAt: stored.created_at,
    source,
    isPrivate: stored.is_private === 1,
    cacheAgeSec:
      source === "live" ? 0 : Math.max(0, Math.round(ageMs / 1000)),
    token: storedToken.data?.attributes ?? null,
    pools: storedPools.data ?? [],
    largestAccounts: storedSolana.largestAccounts ?? [],
    supply: storedSolana.supply ?? null,
    mintAuthorities: storedSolana.mintAccount ?? null,
    holderSource: storedSolana.holderSource ?? "none",
    holderCount: storedSolana.holderCount ?? null,
    // Computed values (sum of pool reserves; 24h change with pool
    // fallback) — the UI must use these, not the raw token fields.
    liquidityUsd: memo.liquidityUsd,
    change24h: memo.change24h,
    fingerprint: stored.fingerprint ?? null,
    memo,
  };
}

/**
 * GET modes:
 * - ?history=1[&limit=N]  — summary list for the history sidebar
 *   (id, token, time, symbol/name, verdict; no raw JSON).
 * - ?scanId=N&view=full   — full stored scan result (memo + stats) for
 *   re-viewing history. No CoinGecko/Solana calls.
 * - ?scanId=N             — verify a stored scan: recompute the audit
 *   fingerprint from the stored raw JSON and compare it with the
 *   fingerprint saved at scan time.
 */
export async function GET(req: Request) {
  try {
    return await handleGet(req);
  } catch (e) {
    // e.g. encrypted payload read without DATA_ENCRYPTION_KEY, or an
    // invalid key format — surface the clear config message instead of a
    // bare 500; other errors stay generic.
    return NextResponse.json(
      { error: safeErrorMessage(e, "Request failed. Please try again.") },
      { status: 500 },
    );
  }
}

async function handleGet(req: Request) {
  const url = new URL(req.url);
  await initDb();

  if (url.searchParams.get("history") !== null) {
    const rawLimit = Number(url.searchParams.get("limit") ?? 50);
    const limit = Number.isInteger(rawLimit)
      ? Math.min(50, Math.max(1, rawLimit))
      : 50;
    // Cursor for "load more": only scans older than this ID.
    const rawBefore = Number(url.searchParams.get("before"));
    const before =
      Number.isInteger(rawBefore) && rawBefore > 0 ? rawBefore : undefined;
    const rows = await listRecentScans(limit, before);
    return NextResponse.json({
      scans: rows.map((r) => ({
        id: r.id,
        tokenAddress: r.token_address,
        createdAt: r.created_at,
        symbol: r.symbol,
        name: r.name,
        verdict: r.verdict,
      })),
    });
  }

  const scanId = Number(url.searchParams.get("scanId"));
  if (!Number.isInteger(scanId) || scanId <= 0) {
    return NextResponse.json(
      { error: "Pass ?scanId=<number> to verify a stored scan." },
      { status: 400 },
    );
  }
  const stored = await getScan(scanId);
  if (!stored) {
    return NextResponse.json({ error: "Scan not found." }, { status: 404 });
  }

  // Private scans are password-protected: viewing or verifying one needs
  // the password chosen at scan time, sent as a header (never in the URL,
  // so it stays out of logs). Only its scrypt hash is stored. Attempts
  // are rate-limited per IP against online guessing.
  if (stored.is_private === 1 && stored.password_hash) {
    const limit = rateLimit(`pw:${clientIp(req)}`, 20, 600_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many password attempts. Try again later." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }
    const password = req.headers.get("x-scan-password") ?? "";
    if (password.length > 128 || !verifyPassword(password, stored.password_hash)) {
      return NextResponse.json(
        {
          error: "This private scan requires its password.",
          code: "password_required",
        },
        { status: 401 },
      );
    }
  }

  if (url.searchParams.get("view") === "full") {
    if (!stored.memo_json) {
      return NextResponse.json(
        { error: "Scan has no stored memo." },
        { status: 404 },
      );
    }
    const memo = JSON.parse(stored.memo_json) as Memo;
    return NextResponse.json(resultFromStored(stored, memo, "history"));
  }

  const match = verifyFingerprint(
    stored.coingecko_token_json,
    stored.coingecko_pools_json,
    stored.solana_json,
    stored.fingerprint,
  );
  return NextResponse.json({
    scanId: stored.id,
    tokenAddress: stored.token_address,
    createdAt: stored.created_at,
    fingerprint: stored.fingerprint,
    match,
  });
}

export async function POST(req: Request) {
  let body: {
    address?: unknown;
    force?: unknown;
    private?: unknown;
    password?: unknown;
  } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (!ADDRESS_RE.test(address)) {
    return NextResponse.json(
      { error: "Invalid Solana token address." },
      { status: 400 },
    );
  }
  // Each scan costs upstream API calls; cap scans per IP so the
  // CoinGecko quota cannot be burned by rotating addresses.
  const scanLimit = rateLimit(`scan:${clientIp(req)}`, 30, 600_000);
  if (!scanLimit.allowed) {
    return NextResponse.json(
      { error: "Too many scans. Try again in a few minutes." },
      { status: 429, headers: { "Retry-After": String(scanLimit.retryAfterSec) } },
    );
  }
  const force = body.force === true;
  // Private scan: stored (encrypted at rest when a key is set) but excluded
  // from the public history and never used as cache for other visitors.
  // It is protected by a user-chosen password (only its scrypt hash is
  // stored); viewing or verifying it later requires that password.
  const isPrivate = body.private === true;
  const password = typeof body.password === "string" ? body.password : "";
  if (isPrivate && (password.length < 8 || password.length > 128)) {
    return NextResponse.json(
      {
        error:
          "Private scans require a password of 8 to 128 characters.",
      },
      { status: 400 },
    );
  }
  const passwordHash = isPrivate ? hashPassword(password) : null;
  const tag = isPrivate ? passwordTag(password) : null;

  // Dedupe key includes privacy: a private request must not join a public
  // run (its scan would land in the public history), and vice versa.
  const dedupeKey = `${address}|${isPrivate ? "private" : "public"}`;
  const existing = inFlight.get(dedupeKey);
  if (existing) {
    const { status, body: resultBody } = await existing;
    return NextResponse.json(resultBody, { status });
  }
  const run = runScan(address, force, isPrivate, passwordHash, tag);
  inFlight.set(dedupeKey, run);
  try {
    const { status, body: resultBody } = await run;
    return NextResponse.json(resultBody, { status });
  } finally {
    inFlight.delete(dedupeKey);
  }
}

async function runScan(
  address: string,
  force: boolean,
  isPrivate: boolean,
  passwordHash: string | null,
  tag: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    await initDb();

    // Recent-scan cache: same token scanned moments ago → serve the stored
    // memo, clearly labelled with its original timestamp. Private scans
    // always run live so the record is the requester's own.
    if (!force && !isPrivate) {
      const latest = await getLatestScanForToken(address);
      if (
        latest?.memo_json &&
        Date.now() - Date.parse(latest.created_at) < CACHE_TTL_MS
      ) {
        const memo = JSON.parse(latest.memo_json) as Memo;
        return { status: 200, body: resultFromStored(latest, memo, "cache") };
      }
    }

    // All independent upstream calls in parallel (5 CoinGecko + 3 Solana RPC).
    const [
      token,
      pools,
      largest,
      supply,
      mint,
      topHolders,
      tokenInfo,
      holdersChart,
    ] = await Promise.allSettled([
      getToken(address),
      getTokenPools(address),
      getTokenLargestAccounts(address),
      getTokenSupply(address),
      getMintAuthorities(address),
      getTopHolders(address, 40),
      getTokenInfo(address),
      getHoldersChart(address, 30),
    ]);

    if (token.status === "rejected") {
      const status = (token.reason as { status?: number } | null)?.status;
      if (status === 404) {
        return {
          status: 404,
          body: {
            error:
              "Token not found on CoinGecko. Check the address and try again.",
          },
        };
      }
      throw token.reason;
    }

    const poolsData = pools.status === "fulfilled" ? pools.value : { data: [] };

    // Deep check trade flow needs the largest pool's address, so it runs
    // as a second wave. Failure degrades to no trade-flow section.
    const topPoolAddress =
      largestReservePool(poolsData.data ?? [])?.attributes?.address ?? null;
    let poolTrades = null;
    if (topPoolAddress) {
      try {
        poolTrades = await getPoolTrades(topPoolAddress);
      } catch {
        poolTrades = null;
      }
    }
    const supplyData =
      supply.status === "fulfilled" ? supply.value.value : null;
    const mintData = mint.status === "fulfilled" ? mint.value : null;

    // Holder source priority — Solana RPC first; CoinGecko top_holders when
    // RPC is rate-limited/empty (public RPC disables
    // getTokenLargestAccounts); empty when neither source has data.
    const rpcAccounts =
      largest.status === "fulfilled" ? largest.value.value : [];
    const cgHolders =
      topHolders.status === "fulfilled"
        ? (topHolders.value.data?.attributes?.holders ?? [])
        : [];
    const infoAttrs =
      tokenInfo.status === "fulfilled"
        ? (tokenInfo.value.data?.attributes ?? null)
        : null;
    let holderSource: "solana-rpc" | "coingecko" | "none" = "none";
    let largestAccounts: LargestAccount[] = [];
    if (rpcAccounts.length > 0) {
      holderSource = "solana-rpc";
      largestAccounts = rpcAccounts;
    } else if (cgHolders.length > 0) {
      holderSource = "coingecko";
      const decimals =
        token.value.data?.attributes?.decimals ?? supplyData?.decimals ?? 0;
      largestAccounts = cgHolders
        .filter((h) => h.address)
        .map((h) => {
          const parsed =
            h.amount !== undefined ? parseFloat(h.amount) : NaN;
          return {
            address: h.address as string,
            amount: h.amount ?? "0",
            decimals,
            uiAmount: Number.isFinite(parsed) ? parsed : null,
            uiAmountString: h.amount ?? "0",
          };
        });
    }
    const holderCount = infoAttrs?.holders?.count ?? null;

    const solanaData = {
      largestAccounts,
      supply: supplyData,
      mintAccount: mintData,
      // Raw CoinGecko holder payloads, stored inside the existing `solana`
      // object so the fingerprint schema ({coingeckoToken, coingeckoPools,
      // solana}) is unchanged and old scans still verify.
      coingeckoTopHolders:
        topHolders.status === "fulfilled" ? topHolders.value : null,
      coingeckoTokenInfo:
        tokenInfo.status === "fulfilled" ? tokenInfo.value : null,
      // Deep-check raw payloads, same storage pattern as above.
      coingeckoPoolTrades: poolTrades,
      coingeckoHoldersChart:
        holdersChart.status === "fulfilled" ? holdersChart.value : null,
      holderSource,
      holderCount,
    };

    // 1. Compute the audit fingerprint over the exact raw payloads.
    const fingerprint = computeFingerprint({
      coingeckoToken: token.value,
      coingeckoPools: poolsData,
      solana: solanaData,
    });

    // 2. Store the raw API responses FIRST (with the fingerprint).
    // Payloads are encrypted at rest when DATA_ENCRYPTION_KEY is set;
    // symbol/name stay plaintext summary columns for the history sidebar.
    const scanId = await saveScan({
      tokenAddress: address,
      coingeckoTokenJson: JSON.stringify(token.value),
      coingeckoPoolsJson: JSON.stringify(poolsData),
      solanaJson: JSON.stringify(solanaData),
      fingerprint,
      symbol: token.value.data?.attributes?.symbol ?? null,
      name: token.value.data?.attributes?.name ?? null,
      isPrivate,
      passwordHash,
      passwordTag: tag,
    });

    // 3. Read the stored row back and compose the memo from stored data only.
    const stored = await getScan(scanId);
    if (!stored) throw new Error("Failed to read back the stored scan");
    const storedToken = JSON.parse(stored.coingecko_token_json ?? "{}");
    const storedPools = JSON.parse(stored.coingecko_pools_json ?? "{}");
    const storedSolana = JSON.parse(stored.solana_json ?? "{}");
    const storedAccounts = storedSolana.largestAccounts ?? [];
    const storedSupply = storedSolana.supply ?? null;
    const storedMint = storedSolana.mintAccount ?? null;
    const storedFingerprint = stored.fingerprint ?? null;
    const storedHolderSource = storedSolana.holderSource ?? "none";
    const storedHolderCount = storedSolana.holderCount ?? null;
    const storedDeep = {
      tokenInfo:
        storedSolana.coingeckoTokenInfo?.data?.attributes ?? null,
      trades: storedSolana.coingeckoPoolTrades ?? null,
      holdersChart: storedSolana.coingeckoHoldersChart ?? null,
    };

    const memo = composeMemo({
      tokenAddress: address,
      token: storedToken,
      pools: storedPools,
      largestAccounts: storedAccounts,
      supply: storedSupply,
      mintAuthorities: storedMint,
      fingerprint: storedFingerprint,
      scanId,
      holderSource: storedHolderSource,
      holderCount: storedHolderCount,
      deep: storedDeep,
    });

    // 4. Cross-check every number against the stored data; abort on mismatch.
    const ok = crossCheckMemo(
      memo,
      storedToken,
      storedPools,
      storedAccounts,
      storedSupply,
      storedMint,
      storedFingerprint,
      storedHolderCount,
      storedDeep,
    );
    if (!ok) {
      return {
        status: 500,
        body: {
          error:
            "Verification failed: memo numbers did not match the stored source data. Scan aborted.",
        },
      };
    }
    await saveScanMemo(scanId, JSON.stringify(memo), memo.verdict);

    return { status: 200, body: resultFromStored(stored, memo, "live") };
  } catch (e) {
    return {
      status: 500,
      body: { error: safeErrorMessage(e, "Scan failed. Please try again.") },
    };
  }
}
