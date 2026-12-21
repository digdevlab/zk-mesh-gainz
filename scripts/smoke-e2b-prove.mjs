// Runtime smoke test for the prebuilt E2B template. It runs nargo execute and
// bb prove inside a real sandbox, then attempts Hyle submission. Without a
// reachable Hyle node, the expected result is "Hyle proof submission failed"
// after proving has succeeded. The sandbox is always killed.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Sandbox } from "@e2b/code-interpreter";
import { deriveConstants, stateDigest } from "./derive-zk-constants.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(path.join(ROOT, "config.ipld.json"), "utf8"));
const constants = deriveConstants();
const recipient = constants.recipients.find((item) => item.name === "api.provider.agent");
const agentIdHash = BigInt(constants.agentIdHash);
const spent = 0n;
const nonce = 0n;
const amount = 1_000_000n;
const stateCommitment = stateDigest(spent, nonce, agentIdHash);
const nextStateCommitment = stateDigest(spent + amount, nonce + 1n, agentIdHash);
const input = {
  agent_id_hash: constants.agentIdHash,
  allowlist_root: constants.allowlistRoot,
  state_commitment: stateCommitment.toString(),
  next_state_commitment: nextStateCommitment.toString(),
  spent_in_window: Number(spent),
  tx_amount: Number(amount),
  per_tx_cap: config.gainz.per_tx_cap,
  daily_cap: config.gainz.daily_cap,
  nonce: Number(nonce),
  recipient_hi: recipient.hi,
  recipient_lo: recipient.lo,
  recipient_digest: recipient.digest,
  allowlist: constants.allowlist,
};

let sandbox;
try {
  sandbox = await Sandbox.create(config.e2b_template_id, {
    apiKey: process.env.E2B_API_KEY,
    timeoutMs: 70_000,
  });
  const startedAt = Date.now();
  let command;
  try {
    command = await sandbox.commands.run(`python3 ${config.e2b.prove_script}`, {
      cwd: "/opt/zk-mesh",
      envs: {
        ZK_INPUT_B64: Buffer.from(JSON.stringify(input), "utf8").toString("base64"),
        ZK_CIRCUIT_DIR: config.e2b.circuit_dir,
        HYLE_NODE_URL: process.env.HYLE_NODE_URL || "http://127.0.0.1:1",
        HYLE_CONTRACT_NAME: config.hyle.contract_name,
      },
      timeoutMs: 50_000,
    });
  } catch (error) {
    if (error && error.result) command = error.result;
    else throw error;
  }
  console.log(JSON.stringify({
    sandbox_id: sandbox.sandboxId,
    elapsed_ms: Date.now() - startedAt,
    exitCode: command.exitCode,
    stdout: String(command.stdout || "").trim().slice(-2000),
    stderr: String(command.stderr || "").trim().slice(-1000),
  }, null, 2));
} finally {
  if (sandbox) {
    console.log("killed:", await sandbox.kill());
  }
}
