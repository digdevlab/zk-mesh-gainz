import { NextResponse } from "next/server";
import { getNearPrice } from "@/lib/oracle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** NEAR/USD spot price for the top bar. 503 when the oracle cannot answer. */
export async function GET() {
  const price = await getNearPrice();
  if (price === null) {
    return NextResponse.json(
      { error: "NEAR price unavailable" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
  // Matches the oracle's own 5-minute revalidation window.
  return NextResponse.json(
    { price },
    { headers: { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" } },
  );
}
