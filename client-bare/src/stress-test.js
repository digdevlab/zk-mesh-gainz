"use strict";

// Bare concurrency test: run up to 10 E2B sandboxes in parallel through the
// gateway. Each worker uses its own fresh agent id so every proof starts at
// spentInWindow = 0 and no two concurrent proofs race on the same state.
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

async function main() {
  const argv = typeof Bare !== "undefined" ? Bare.argv.slice(2) : process.argv.slice(2);
  const args = parseArgs(argv);
  const gatewayUrl = args.gateway || "http://127.0.0.1:8080";
  const requested = Number(args.count || 10);
  const count = Math.max(1, Math.min(10, Number.isFinite(requested) ? requested : 10));
  const amount = Number(args.amount || 1_000_000);
  const recipient = args.recipient || "api.provider.agent";
  const runId = `stress-${Date.now()}`;
  const client = new ZkMeshClient({ gatewayUrl });

  const startedAt = Date.now();
  const workers = Array.from({ length: count }, async (_, index) => {
    const agentId = `${runId}-${index}`;
    const before = await client.networkState(agentId);
    if (before.agent.spentInWindow !== 0) {
      throw new Error(`worker ${index}: initial spentInWindow must be 0`);
    }
    const result = await client.transfer({ amount, recipient, agentId });
    return {
      worker: index,
      agent_id: agentId,
      ok: result.ok === true,
      microvm_id: result.microvm_id,
      elapsed_ms: result.elapsed_ms,
      hyle_tx_hash: result.hyle_tx_hash,
    };
  });

  const settled = await Promise.allSettled(workers);
  const results = settled.map((entry, index) => {
    if (entry.status === "fulfilled") return entry.value;
    return { worker: index, ok: false, error: entry.reason && entry.reason.message };
  });
  const passed = results.filter((item) => item.ok);
  const failed = results.filter((item) => !item.ok);
  const times = passed.map((item) => item.elapsed_ms).filter((value) => typeof value === "number");
  const summary = {
    ok: failed.length === 0,
    concurrency: count,
    passed: passed.length,
    failed: failed.length,
    total_ms: Date.now() - startedAt,
    avg_ms: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
    max_ms: times.length ? Math.max(...times) : null,
    results,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (failed.length > 0) {
    if (typeof Bare !== "undefined") Bare.exit(1);
    else process.exit(1);
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error.message }));
  if (typeof Bare !== "undefined") Bare.exit(1);
  else process.exit(1);
});
