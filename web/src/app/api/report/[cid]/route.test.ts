import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/near", () => ({
  reportAnchor: vi.fn(async () => true),
}));
import { GET } from "./route";
import { POST as postRange } from "../../range/route";
import { ANCHORED_REPORTS } from "@/lib/network";
import { DEFAULT_CONFIG, PRESETS } from "@/lib/presets";
import type { PresetId } from "@/lib/presets";

function request(cid: string, query = "") {
  return new Request(`https://gainz.test/api/report/${cid}${query}`);
}

function params(cid: string) {
  return { params: Promise.resolve({ cid }) };
}

function flip(cid: string) {
  return cid.slice(0, -1) + (cid.endsWith("a") ? "b" : "a");
}

/** The report the browser posts: the same route and the same body `/api/range` takes. */
async function runRange(preset: PresetId, config = DEFAULT_CONFIG) {
  const response = await postRange(
    new Request("https://gainz.test/api/range", {
      method: "POST",
      body: JSON.stringify({ policy: PRESETS[preset].policy, config }),
    }),
  );
  expect(response.status).toBe(200);
  const { report } = await response.json();
  return report as { report_cid: string; report_hash: string; verdict: string };
}

describe("GET /api/report/[cid]", () => {
  it("resolves both hashes anchored on NEAR testnet with no query", async () => {
    for (const preset of Object.keys(ANCHORED_REPORTS) as PresetId[]) {
      const cid = ANCHORED_REPORTS[preset].reportHash;

      const response = await GET(request(cid), params(cid));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("s-maxage=3600");
      expect(body).toMatchObject({ preset, seed: DEFAULT_CONFIG.seed });
      expect(body.report.report_cid).toBe(cid);
      expect(body.report.report_hash).toBe(cid);
      expect(body.report.verdict).toBe(ANCHORED_REPORTS[preset].verdict);
    }
  });

  it("resolves the report the range endpoint just produced", async () => {
    const posted = await runRange("hardened");
    const cid = posted.report_cid;

    const response = await GET(request(cid), params(cid));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.report).toMatchObject({
      report_cid: cid,
      report_hash: posted.report_hash,
      verdict: posted.verdict,
    });
  });

  it("follows the seed in the query", async () => {
    const posted = await runRange("weak", { ...DEFAULT_CONFIG, seed: 4242 });

    const response = await GET(request(posted.report_cid, "?seed=4242"), params(posted.report_cid));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ preset: "weak", seed: 4242 });
    expect(body.report.report_cid).toBe(posted.report_cid);
  });

  it("answers 404 when no preset produces the hash", async () => {
    const cid = flip(ANCHORED_REPORTS.weak.reportHash);

    const response = await GET(request(cid), params(cid));

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toHaveProperty("error");
  });

  it("refuses a hash that is not a CIDv1 sha2-256 hash and a seed that is not a count", async () => {
    const cid = ANCHORED_REPORTS.weak.reportHash;

    expect((await GET(request("not-a-cid"), params("not-a-cid"))).status).toBe(400);
    expect((await GET(request(cid.slice(0, -1)), params(cid.slice(0, -1)))).status).toBe(400);
    expect((await GET(request(cid, "?seed=-1"), params(cid))).status).toBe(400);
    expect((await GET(request(cid, "?seed=1.5"), params(cid))).status).toBe(400);
  });
});
