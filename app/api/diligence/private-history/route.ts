import { NextResponse } from "next/server";
import { initDb, listPrivateScansByTag } from "@/lib/store";
import { passwordTag } from "@/lib/password";

/**
 * Private history: POST { password } → summary list of the private scans
 * made with that password. Entering the password is enough — no scan ID
 * needed. The password is matched via its scrypt lookup tag
 * (lib/password.ts); an unknown password simply returns an empty list.
 * Opening or verifying a scan from the list still requires the password
 * check on the main diligence route.
 */
export async function POST(req: Request) {
  let body: { password?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) {
    return NextResponse.json(
      { error: "Enter your private-scan password." },
      { status: 400 },
    );
  }
  try {
    await initDb();
    const rows = await listPrivateScansByTag(passwordTag(password), 50);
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
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Request failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
