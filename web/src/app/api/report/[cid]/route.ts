import { NextResponse } from "next/server";
import { DEFAULT_CONFIG, PRESETS } from "@/lib/presets";
import { compilePolicy } from "@/lib/policy";
import { buildReport } from "@/lib/report";
import { reportAnchor } from "@/lib/near";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The only shape `cidV1DagCbor` produces: CIDv1, dag-cbor, sha2-256. */
const CID = /^bafy[a-z2-7]{55}$/;
/** A hit is immutable: the policy and the range config alone decide the hash. */
const HIT = { "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400" };
const MISS = { "cache-control": "no-store" };

/**
 * Resolve a posted report hash back to the report that produced it.
 *
 * The hash excludes the clock, so it depends only on the policy and the range
 * budget: recomputing the range is the verification. The hash does not name a
 * policy, so every preset is tried and the anchored hashes resolve with no
 * query at all. A hash that no preset produces with that seed resolves to
 * nothing, which is what makes a swapped report detectable.
 */
export async function GET(request: Request, { params }: { params: Promise<{ cid: string }> }) {
  const { cid } = await params;
  if (!CID.test(cid)) {
    return NextResponse.json(
      { error: "report hash must be a CIDv1 sha2-256 hash (bafy…)" },
      { status: 400, headers: MISS },
    );
  }

  const seed = Number(new URL(request.url).searchParams.get("seed") ?? DEFAULT_CONFIG.seed);
  if (!Number.isSafeInteger(seed) || seed < 0) {
    return NextResponse.json(
      { error: "seed must be a non-negative integer" },
      { status: 400, headers: MISS },
    );
  }

  for (const [preset, { policy }] of Object.entries(PRESETS)) {
    const report = buildReport(compilePolicy(policy), { ...DEFAULT_CONFIG, seed }, Date.now());
    if (report.report_cid === cid) {
      const anchored = await reportAnchor(cid);
      return NextResponse.json(
        { preset, seed, report, anchored },
        { status: 200, headers: anchored ? HIT : MISS },
      );
    }
  }

  return NextResponse.json(
    { error: `no preset produces this report hash with seed ${seed}` },
    { status: 404, headers: MISS },
  );
}
