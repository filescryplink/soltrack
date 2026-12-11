import { NextResponse } from "next/server";
import { getToken, getTokenPools } from "@/lib/coingecko";
import { getTokenLargestAccounts, getTokenSupply } from "@/lib/solana";
import { getScan, initDb, saveScan, saveScanMemo } from "@/lib/store";
import { composeMemo, crossCheckMemo } from "@/lib/memo";

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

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
    const [token, pools, largest, supply] = await Promise.allSettled([
      getToken(address),
      getTokenPools(address),
      getTokenLargestAccounts(address),
      getTokenSupply(address),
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
    const largestData =
      largest.status === "fulfilled" ? largest.value.value : [];
    const supplyData =
      supply.status === "fulfilled" ? supply.value.value : null;

    // 1. Store the raw API responses FIRST.
    await initDb();
    const scanId = await saveScan({
      tokenAddress: address,
      coingeckoTokenJson: JSON.stringify(token.value),
      coingeckoPoolsJson: JSON.stringify(poolsData),
      solanaJson: JSON.stringify({
        largestAccounts: largestData,
        supply: supplyData,
      }),
    });

    // 2. Read the stored row back and compose the memo from stored data only.
    const stored = await getScan(scanId);
    if (!stored) throw new Error("Failed to read back the stored scan");
    const storedToken = JSON.parse(stored.coingecko_token_json ?? "{}");
    const storedPools = JSON.parse(stored.coingecko_pools_json ?? "{}");
    const storedSolana = JSON.parse(stored.solana_json ?? "{}");
    const storedAccounts = storedSolana.largestAccounts ?? [];
    const storedSupply = storedSolana.supply ?? null;

    const memo = composeMemo({
      tokenAddress: address,
      token: storedToken,
      pools: storedPools,
      largestAccounts: storedAccounts,
      supply: storedSupply,
    });

    // 3. Cross-check every number against the stored data; abort on mismatch.
    const ok = crossCheckMemo(
      memo,
      storedToken,
      storedPools,
      storedAccounts,
      storedSupply,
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
      memo,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Scan failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
