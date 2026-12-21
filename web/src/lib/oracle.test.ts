import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getNearPrice } from "./oracle";

// The success and non-2xx paths are covered end-to-end in
// `src/app/api/near-price/route.test.ts`; only the guards the route cannot
// reach are asserted here.

beforeEach(() => {
  // The module logs every failure; keep the test output clean.
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getNearPrice", () => {
  it("returns null when the payload carries no usable price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ near: {} }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(getNearPrice()).resolves.toBeNull();
  });

  it("returns null when the request throws", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await expect(getNearPrice()).resolves.toBeNull();
  });
});
