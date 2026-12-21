"use strict";

// Bare end-to-end test. It starts from a fresh agent whose initial
// spentInWindow is exactly 0, transfers once, and verifies the state update.
const { ZkMeshClient } = require("./e2b-bare-client");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function main() {
  const argv = typeof Bare !== "undefined" ? Bare.argv.slice(2) : process.argv.slice(2);
  const args = parseArgs(argv);
  const gatewayUrl = args.gateway || "http://127.0.0.1:8080";
  const amount = Number(args.amount || 1_000_000);
  const recipient = args.recipient || "api.provider.agent";
  const agentId = args["agent-id"] || `e2e-${Date.now()}`;
  const client = new ZkMeshClient({ gatewayUrl, agentId });

  const before = await client.networkState(agentId);
  assert(before.agent.spentInWindow === 0, `initial spentInWindow must be 0, got ${before.agent.spentInWindow}`);
  assert(before.agent.nonce === 0, `initial nonce must be 0, got ${before.agent.nonce}`);
  assert(before.mode !== "unconfigured", "gateway has no E2B_API_KEY and is not in simulation mode");

  const result = await client.transfer({ amount, recipient, agentId });
  assert(result.ok === true, "transfer response must be ok");
  assert(result.microvm_id, "response must include the E2B microVM id");
  assert(result.spent_in_window === 0, "proof must start from zero spend");
  assert(result.next_spent_in_window === amount, "next spend must equal tx_amount");
  assert(result.next_nonce === 1, "next nonce must be 1");
  assert(/^0x[0-9a-f]{64}$/i.test(result.state_commitment), "state_commitment must be 32-byte hex");
  assert(/^0x[0-9a-f]{64}$/i.test(result.next_state_commitment), "next_state_commitment must be 32-byte hex");
  assert(result.state_commitment !== result.next_state_commitment, "state commitment must change");

  const after = await client.networkState(agentId);
  assert(after.agent.spentInWindow === amount, "gateway state must reflect the spent amount");
  assert(after.agent.nonce === 1, "gateway state must advance the nonce");

  console.log(JSON.stringify({
    ok: true,
    agent_id: agentId,
    mode: before.mode,
    microvm_id: result.microvm_id,
    hyle_tx_hash: result.hyle_tx_hash,
    hyle_explorer_url: result.hyle_explorer_url,
    state_commitment: result.state_commitment,
    next_state_commitment: result.next_state_commitment,
    spentInWindow: after.agent.spentInWindow,
    elapsed_ms: result.elapsed_ms,
    simulated: result.simulated === true,
  }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error.message }));
  if (typeof Bare !== "undefined") Bare.exit(1);
  else process.exit(1);
});
