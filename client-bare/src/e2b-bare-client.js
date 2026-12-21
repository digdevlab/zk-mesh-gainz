"use strict";

// Dependency-free Bare REST client for the ZK-Mesh x GAINZ B2B gateway.
// The gateway owns the E2B API key and runs the prebuilt microVM. The client
// only sends public payment intent and receives proof/state metadata.
const { httpJson } = require("./http-json");

class ZkMeshClient {
  /**
   * @param {{gatewayUrl?: string, agentId?: string, timeoutMs?: number}} [options]
   */
  constructor(options = {}) {
    this.gatewayUrl = String(options.gatewayUrl || "http://127.0.0.1:8080").replace(/\/$/, "");
    this.agentId = options.agentId || undefined;
    this.timeoutMs = options.timeoutMs || 65_000;
  }

  async networkState(agentId = this.agentId) {
    const query = agentId ? `?agent_id=${encodeURIComponent(agentId)}` : "";
    return httpJson(`${this.gatewayUrl}/v1/network-state${query}`, {
      timeoutMs: this.timeoutMs,
    });
  }

  /**
   * Request one GAINZ-guarded transfer. The gateway runs deterministic
   * pre-flight checks before it creates an E2B sandbox.
   */
  async transfer({ amount, recipient, agentId = this.agentId }) {
    return httpJson(`${this.gatewayUrl}/v1/transfer`, {
      method: "POST",
      body: {
        ...(agentId ? { agent_id: agentId } : {}),
        tx_amount: amount,
        recipient,
      },
      timeoutMs: this.timeoutMs,
    });
  }

  async health() {
    return httpJson(`${this.gatewayUrl}/health`, { timeoutMs: 10_000 });
  }
}

module.exports = { ZkMeshClient };
