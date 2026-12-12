import { NextResponse } from "next/server";
import { initDb, listPrivateScansByTag } from "@/lib/store";
import { passwordTag } from "@/lib/password";
import { clientIp, rateLimit } from "@/lib/ratelimit";

/**
 * Private history: POST { password } → summary list of the private scans
 * made with that password. Entering the password is enough — no scan ID
 * needed. The password is matched via its scrypt lookup tag
 * (lib/password.ts); an unknown password simply returns an empty list.
 * Opening or verifying a scan from the list still requires the password
 * check on the main diligence route. Attempts are rate-limited per IP
 * (shared bucket with the view/verify password gate).
 */
export async function POST(req: Request) {
  const limit = rateLimit(`pw:${clientIp(req)}`, 20, 600_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many password attempts. Try again later." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }
  let body: { password?: unknown; before?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (!password || password.length > 128) {
    return NextResponse.json(
      { error: "Enter your private-scan password." },
      { status: 400 },
    );
  }
  // Cursor for "load more": only scans older than this ID.
  const before =
    typeof body.before === "number" &&
    Number.isInteger(body.before) &&
    body.before > 0
      ? body.before
      : undefined;
  try {
    await initDb();
    const rows = await listPrivateScansByTag(passwordTag(password), 20, before);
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
  } catch {
    return NextResponse.json(
      { error: "Request failed. Please try again." },
      { status: 500 },
    );
  }
}
