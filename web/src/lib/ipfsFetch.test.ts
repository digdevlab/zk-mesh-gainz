import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipfsGatewayReachable } from "./ipfsFetch";

const PRIMARY = "https://primary.example/ipfs/";
const FALLBACK = "https://fallback.example/ipfs/";
const PROBE_CID = "QmT78zSuBmuS4z925WZfrqQ1qHaJ56DQaTfyMUF7F8ff5o";

const ENV_KEYS = [
  "IPFS_GATEWAY_PRIMARY",
  "IPFS_GATEWAY_FALLBACK",
  "IPFS_GATEWAY",
  "IPFS_PROBE_CID",
] as const;

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.IPFS_GATEWAY_PRIMARY = PRIMARY;
  process.env.IPFS_GATEWAY_FALLBACK = FALLBACK;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.unstubAllGlobals();
});

const reply = (body: string, status = 200) => new Response(body, { status });

describe("ipfsGatewayReachable", () => {
  it("reports online only after the gateway serves the probe CID with content", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply("Hello World\n"));
    vi.stubGlobal("fetch", fetchMock);

    const probe = await ipfsGatewayReachable();

    expect(probe.reachable).toBe(true);
    expect(probe.gateway).toBe(PRIMARY);
    expect(probe.probeCid).toBe(PROBE_CID);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${PRIMARY}${PROBE_CID}`);
  });

  it("stays offline when the gateway answers 400 instead of serving content", async () => {
    // Pinata's answer to the bare gateway root; this used to count as reachable.
    const fetchMock = vi.fn().mockResolvedValue(reply("bad request", 400));
    vi.stubGlobal("fetch", fetchMock);

    const probe = await ipfsGatewayReachable();

    expect(probe.reachable).toBe(false);
    expect(probe.rateLimited).toBe(false);
    expect(probe.httpStatus).toBe(400);
    expect(probe.attempts).toHaveLength(2); // primary + fallback both tried
  });

  it("reports rate limited when every gateway answers 429", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply("slow down", 429)));

    const probe = await ipfsGatewayReachable();

    expect(probe.reachable).toBe(false);
    expect(probe.rateLimited).toBe(true);
  });

  it("stays offline when a 200 carries no bytes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply("")));

    const probe = await ipfsGatewayReachable();

    expect(probe.reachable).toBe(false);
    expect(probe.attempts[0]?.error).toContain("without content");
  });

  it("reports not-configured without touching the network", async () => {
    delete process.env.IPFS_GATEWAY_PRIMARY;
    delete process.env.IPFS_GATEWAY_FALLBACK;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const probe = await ipfsGatewayReachable();

    expect(probe.gateway).toBe("not-configured");
    expect(probe.reachable).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
