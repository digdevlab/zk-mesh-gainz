// Local gateway contract test in explicit simulation mode.
// This checks pre-flight ordering, state transitions, and persistence without
// spending E2B credits or claiming a real proof/settlement.
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 18080 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;

const child = spawn(process.execPath, ["orchestrator-hermes/b2b-gateway.js"], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", ZK_MESH_SIMULATE: "1", E2B_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
child.stdout.on("data", (chunk) => { logs += chunk; });
child.stderr.on("data", (chunk) => { logs += chunk; });

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function json(pathname, options) {
  const response = await fetch(`${base}${pathname}`, options);
  const payload = await response.json();
  return { status: response.status, payload };
}

try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const health = await fetch(`${base}/health`);
      if (health.ok) {
        ready = true;
        break;
      }
    } catch {}
    await delay(100);
  }
  assert(ready, `gateway did not start: ${logs}`);

  const state = await json("/v1/network-state?agent_id=test-agent");
  assert(state.status === 200, "network-state status");
  assert(state.payload.agent.spentInWindow === 0, "initial spentInWindow is 0");
  assert(state.payload.agent.nonce === 0, "initial nonce is 0");

  const overCap = await json("/v1/transfer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agent_id: "test-agent", tx_amount: 9_000_000, recipient: "api.provider.agent" }),
  });
  assert(overCap.status === 403 && overCap.payload.stage === "preflight" && overCap.payload.rule === "1", "over-cap pre-flight");

  const badRecipient = await json("/v1/transfer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agent_id: "test-agent", tx_amount: 1_000_000, recipient: "attacker.agent" }),
  });
  assert(badRecipient.status === 403 && badRecipient.payload.rule === "6", "allowlist pre-flight");

  const zero = await json("/v1/transfer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agent_id: "test-agent", tx_amount: 0, recipient: "api.provider.agent" }),
  });
  assert(zero.status === 403 && zero.payload.rule === "1", "zero amount pre-flight");

  const failedState = await json("/v1/network-state?agent_id=test-agent");
  assert(failedState.payload.agent.spentInWindow === 0 && failedState.payload.agent.nonce === 0, "pre-flight rejections do not change state");

  const ok = await json("/v1/transfer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agent_id: "test-agent", tx_amount: 1_000_000, recipient: "api.provider.agent" }),
  });
  assert(ok.status === 200 && ok.payload.ok === true, `valid transfer failed: ${JSON.stringify(ok.payload)}`);
  assert(ok.payload.spent_in_window === 0 && ok.payload.next_spent_in_window === 1_000_000, "spend transition");
  assert(ok.payload.nonce === 0 && ok.payload.next_nonce === 1, "nonce transition");
  assert(ok.payload.state_commitment !== ok.payload.next_state_commitment, "state commitment changes");
  assert(ok.payload.simulated === true, "simulation flag is explicit");

  const after = await json("/v1/network-state?agent_id=test-agent");
  assert(after.payload.agent.spentInWindow === 1_000_000, "persisted spend");
  assert(after.payload.agent.nonce === 1, "persisted nonce");
  assert(after.payload.agent.state_commitment === ok.payload.next_state_commitment, "persisted commitment equals proof output");

  console.log(JSON.stringify({
    ok: true,
    mode: "gateway-simulation-only",
    microvm_id: ok.payload.microvm_id,
    state_commitment: ok.payload.state_commitment,
    next_state_commitment: ok.payload.next_state_commitment,
    spentInWindow: after.payload.agent.spentInWindow,
  }, null, 2));
} catch (error) {
  console.error(error.message);
  console.error(logs);
  process.exitCode = 1;
} finally {
  child.kill();
}
