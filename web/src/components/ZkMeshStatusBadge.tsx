"use client";

import { useState } from "react";

interface ZkMeshResult {
  ok?: boolean;
  stage?: string;
  error?: string;
  rule?: string;
  microvm_id?: string;
  hyle_tx_hash?: string;
  hyle_explorer_url?: string;
  state_commitment?: string;
  next_state_commitment?: string;
  spent_in_window?: number;
  next_spent_in_window?: number;
  recipient?: string;
  simulated?: boolean;
  proof_bytes?: number;
}

type Status = "idle" | "running" | "success" | "error";

function shortHex(value?: string): string {
  if (!value) return "—";
  return value.length <= 18 ? value : `${value.slice(0, 10)}…${value.slice(-6)}`;
}

function shortId(value?: string): string {
  if (!value) return "—";
  return value.length <= 24 ? value : `${value.slice(0, 12)}…${value.slice(-8)}`;
}

/**
 * Live ZK-Mesh badge for the enforcement console. One click asks the server
 * route to pre-flight a 1-unit transfer, boot an E2B microVM, prove the unified
 * Noir circuit, submit to Hyle L1, and kill the microVM in finally.
 */
export default function ZkMeshStatusBadge() {
  const [status, setStatus] = useState<Status>("idle");
  const [result, setResult] = useState<ZkMeshResult | null>(null);

  const run = async () => {
    setStatus("running");
    setResult(null);
    try {
      const response = await fetch("/api/zk-mesh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tx_amount: 1_000_000,
          recipient: "api.provider.agent",
          spent_in_window: 0,
          nonce: 0,
        }),
      });
      const payload = (await response.json()) as ZkMeshResult;
      setResult(payload);
      setStatus(response.ok && payload.ok ? "success" : "error");
    } catch (cause) {
      setResult({ ok: false, error: cause instanceof Error ? cause.message : "ZK-Mesh request failed" });
      setStatus("error");
    }
  };

  const txLink = result?.hyle_explorer_url || "";
  const txHash = result?.hyle_tx_hash || "";

  return (
    <div className={`zk-mesh-badge zk-mesh-${status}`} aria-live="polite">
      <div className="zk-mesh-head">
        <div>
          <span className="zk-mesh-kicker">ZK-Mesh × GAINZ</span>
          <strong>Confidential E2B proof runtime</strong>
        </div>
        <button
          type="button"
          className="secondary zk-mesh-run"
          onClick={() => void run()}
          disabled={status === "running"}
        >
          {status === "running" ? "proving…" : "Run ZK-Mesh proof"}
        </button>
      </div>

      {status === "idle" ? (
        <p className="zk-mesh-note">
          Pre-flight checks run before E2B boots. The proof reveals only commitments, not caps or amounts.
        </p>
      ) : null}

      {status === "running" ? (
        <p className="zk-mesh-note">Checking GAINZ rules → booting microVM → UltraHonk prove → Hylé L1…</p>
      ) : null}

      {result && status === "error" ? (
        <p className="zk-mesh-error" role="alert">
          {result.rule ? `Rule #${result.rule}: ` : ""}
          {result.error || "ZK-Mesh proof failed"}
        </p>
      ) : null}

      {result && status === "success" ? (
        <div className="zk-mesh-grid">
          <div>
            <span>E2B microVM</span>
            <code title={result.microvm_id}>{shortId(result.microvm_id)}</code>
          </div>
          <div>
            <span>State commitment</span>
            <code title={`${result.state_commitment} → ${result.next_state_commitment}`}>
              {shortHex(result.state_commitment)} → {shortHex(result.next_state_commitment)}
            </code>
          </div>
          <div>
            <span>Hylé L1 transaction</span>
            {txHash && txLink ? (
              <a href={txLink} target="_blank" rel="noreferrer" title={txHash}>
                {shortHex(txHash)} ↗
              </a>
            ) : (
              <code title={txHash}>{txHash ? shortHex(txHash) : "submitted"}</code>
            )}
          </div>
          <div>
            <span>Spend transition</span>
            <code>
              {result.spent_in_window ?? 0} → {result.next_spent_in_window ?? 0} micro
            </code>
          </div>
          {result.simulated ? (
            <p className="zk-mesh-note zk-mesh-wide">
              Simulation mode: no E2B sandbox was created for this response.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
