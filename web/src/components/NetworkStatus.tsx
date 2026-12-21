"use client";

import { useCallback, useEffect, useState } from "react";
import { NETWORK, explorerAccount } from "@/lib/network";

type IpfsState = "online" | "limited" | "offline" | "not-configured";

/** `/api/ipfs-status` gateway status → the badge state it shows. */
const IPFS_STATE: Record<string, IpfsState> = {
  "gateway-reachable": "online",
  "gateway-rate-limited": "limited",
  "gateway-not-configured": "not-configured",
};

const IPFS_BADGE: Record<IpfsState, { tone: string; title: string }> = {
  online: { tone: "chip-live", title: "The configured IPFS gateway served the probe CID" },
  limited: {
    tone: "chip-quiet",
    title: "The gateway is up but rate limiting this IP, so content requests may fail",
  },
  offline: { tone: "chip-bad", title: "The configured IPFS gateway did not answer" },
  "not-configured": {
    tone: "chip-quiet",
    title:
      "IPFS gateway not configured. Set IPFS_GATEWAY_PRIMARY (and optionally IPFS_GATEWAY_FALLBACK) to enable reachability checks.",
  },
};

/**
 * Live chain badge for the top bar: real block height and RPC latency from
 * `https://rpc.testnet.fastnear.com`, refreshed on click and every 30s, plus a
 * once-per-load check that the deployed contract matches this repo's wasm.
 * IPFS reachability is tracked separately so an RPC failure does not hide it.
 */
export default function NetworkStatus() {
  const [height, setHeight] = useState<number | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** `null` until the check answers; the two error fields say why it failed. */
  const [build, setBuild] = useState<{
    verified: boolean;
    chainError: string | null;
    artifactError: string | null;
  } | null>(null);
  /** `null` until the gateway probe answers; also `not-configured` when no gateway env vars are set. */
  const [ipfsState, setIpfsState] = useState<IpfsState | null>(null);
  /** NEAR/USD spot price; `null` while loading or when the oracle is unavailable. */
  const [nearPrice, setNearPrice] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/network", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "RPC unreachable");
      setHeight(payload.blockHeight as number);
      setLatency(payload.latencyMs as number);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "RPC unreachable");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    let active = true;
    const checkGateway = async () => {
      try {
        const response = await fetch("/api/ipfs-status", { cache: "no-store" });
        const payload = await response.json();
        if (!active) return;
        setIpfsState(IPFS_STATE[payload.status as string] ?? "offline");
      } catch {
        if (active) setIpfsState("offline");
      }
    };
    void checkGateway();
    const timer = setInterval(() => void checkGateway(), 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadPrice = async () => {
      try {
        const response = await fetch("/api/near-price", { cache: "no-store" });
        const payload = await response.json();
        if (!active) return;
        setNearPrice(response.ok && typeof payload.price === "number" ? payload.price : null);
      } catch {
        if (active) setNearPrice(null);
      }
    };
    void loadPrice();
    // The oracle itself revalidates every 5 minutes server-side; match that here.
    const timer = setInterval(() => void loadPrice(), 300_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const failed = (message: string) => ({
      verified: false,
      chainError: message,
      artifactError: null,
    });
    fetch("/api/contract-verification", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (!active) return;
        if (!payload) {
          setBuild(failed("contract-verification request failed"));
          return;
        }
        setBuild({
          verified: payload.verified === true,
          chainError: payload.chainError ?? null,
          artifactError: payload.artifactError ?? null,
        });
      })
      .catch((cause) => {
        if (active) {
          setBuild(
            failed(cause instanceof Error ? cause.message : "contract-verification unreachable"),
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const ipfsBadge = ipfsState === null ? null : IPFS_BADGE[ipfsState];

  return (
    <>
      <a
        className={`chip ${error ? "chip-bad" : "chip-live"}`}
        href={explorerAccount(NETWORK.vault)}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          // A click refreshes the number; the link still opens the contract page.
          event.preventDefault();
          void refresh();
        }}
        title={[
          error ? `NEAR RPC error: ${error}` : `Block ${height ?? "…"} · RPC ${latency ?? "…"}ms`,
          build === null
            ? "build: checking"
            : build.chainError
              ? `build: unchecked, chain read failed (${build.chainError})`
              : build.artifactError
                ? `build: unverified, ${build.artifactError}`
                : `build: ${build.verified ? "verified" : "unknown"}`,
          "click to refresh, opens the contract on nearblocks",
        ].join(" · ")}
      >
        <span className={error ? "dot dot-bad" : "dot"} aria-hidden />
        {error
          ? "rpc down"
          : loading && height === null
            ? "connecting…"
            : `testnet · ${height === null ? "…" : height.toLocaleString("en-US")}`}
        {build === null ? null : build.chainError ? (
          <span className="build-error" title={`NEAR RPC error: ${build.chainError}`}>
            {" · build unchecked"}
          </span>
        ) : build.artifactError ? (
          <span className="build-error" title={build.artifactError}>
            {" · build unverified"}
          </span>
        ) : (
          <span className={build.verified ? "build-ok" : "build-unknown"}>
            {` · ${build.verified ? "verified build" : "unknown build"}`}
          </span>
        )}
      </a>
      {/* Its own chip so it wraps on narrow screens instead of truncating the chain badge. */}
      <span
        className={`chip ${ipfsBadge?.tone ?? "chip-quiet"}`}
        title={ipfsBadge?.title ?? "Checking the configured IPFS gateway"}
      >
        ipfs {ipfsState ?? "…"}
      </span>
      <span
        className={nearPrice === null ? "chip chip-quiet" : "chip"}
        title={
          nearPrice === null
            ? "NEAR/USD price unavailable (oracle unreachable)"
            : "NEAR/USD spot price, refreshed every 5 minutes"
        }
      >
        near {nearPrice === null ? "…" : `$${nearPrice.toFixed(2)}`}
      </span>
    </>
  );
}
