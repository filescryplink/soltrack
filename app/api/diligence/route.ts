import { NextResponse } from "next/server";
import { getToken, getTokenInfo, getTokenPools, getTopHolders } from "@/lib/coingecko";
import {
  getMintAuthorities,
  getTokenLargestAccounts,
  getTokenSupply,
  type LargestAccount,
} from "@/lib/solana";
import { getScan, initDb, saveScan, saveScanMemo } from "@/lib/store";
import { composeMemo, crossCheckMemo } from "@/lib/memo";
import { computeFingerprint, verifyFingerprint } from "@/lib/fingerprint";

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Verify a stored scan: recompute the audit fingerprint from the stored raw
 * JSON and compare it with the fingerprint saved at scan time. If they
 * match, the memo's numbers come from exactly the data shown.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const scanId = Number(url.searchParams.get("scanId"));
  if (!Number.isInteger(scanId) || scanId <= 0) {
    return NextResponse.json(
      { error: "Pass ?scanId=<number> to verify a stored scan." },
      { status: 400 },
    );
  }
  await initDb();
  const stored = await getScan(scanId);
  if (!stored) {
    return NextResponse.json({ error: "Scan not found." }, { status: 404 });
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
  let body: { address?: unknown } = {};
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

  try {
    const [token, pools, largest, supply, mint, topHolders, tokenInfo] =
      await Promise.allSettled([
        getToken(address),
        getTokenPools(address),
        getTokenLargestAccounts(address),
        getTokenSupply(address),
        getMintAuthorities(address),
        getTopHolders(address, 40),
        getTokenInfo(address),
      ]);

    if (token.status === "rejected") {
      const status = (token.reason as { status?: number } | null)?.status;
      if (status === 404) {
        return NextResponse.json(
          {
            error:
              "Token not found on CoinGecko. Check the address and try again.",
          },
          { status: 404 },
        );
      }
      throw token.reason;
    }

    const poolsData = pools.status === "fulfilled" ? pools.value : { data: [] };
    const supplyData =
      supply.status === "fulfilled" ? supply.value.value : null;
    const mintData = mint.status === "fulfilled" ? mint.value : null;

    // FIX 1: holder source priority — Solana RPC first; CoinGecko
    // top_holders when RPC is rate-limited/empty (public RPC disables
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
    await initDb();
    const scanId = await saveScan({
      tokenAddress: address,
      coingeckoTokenJson: JSON.stringify(token.value),
      coingeckoPoolsJson: JSON.stringify(poolsData),
      solanaJson: JSON.stringify(solanaData),
      fingerprint,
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
    const storedHolderSource =
      storedSolana.holderSource ?? "none";
    const storedHolderCount = storedSolana.holderCount ?? null;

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
    );
    if (!ok) {
      return NextResponse.json(
        {
          error:
            "Verification failed: memo numbers did not match the stored source data. Scan aborted.",
        },
        { status: 500 },
      );
    }
    await saveScanMemo(scanId, JSON.stringify(memo));

    return NextResponse.json({
      scanId,
      tokenAddress: address,
      token: storedToken.data?.attributes ?? null,
      pools: storedPools.data ?? [],
      largestAccounts: storedAccounts,
      supply: storedSupply,
      mintAuthorities: storedMint,
      holderSource: storedHolderSource,
      holderCount: storedHolderCount,
      // FIX 3/4: computed values (sum of pool reserves; 24h change with
      // pool fallback) — the UI must use these, not the raw token fields.
      liquidityUsd: memo.liquidityUsd,
      change24h: memo.change24h,
      fingerprint: storedFingerprint,
      memo,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Scan failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
