#!/usr/bin/env node
/**
 * ZK-Mesh x GAINZ B2B quota gateway and REST bridge.
 *
 * Responsibilities:
 *  - pre-flight GAINZ guard before spending E2B compute credits;
 *  - serialize agent state and compute Poseidon BN254 state commitments;
 *  - run the prebuilt E2B microVM, always killing it in finally;
 *  - expose /v1/network-state and /v1/transfer for the web console and Bare client.
 *
 * No secrets are read from disk. E2B_API_KEY and other credentials come only
 * from the gateway process environment (ephemeral RAM / Vercel env vars).
 */
import http from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Sandbox } from "@e2b/code-interpreter";
import { poseidon3 } from "poseidon-lite";
import {
  ZK_MESH_DOMAIN,
  GAINZ_STATE_DOMAIN,
  recipientFields,
  stateDigest,
} from "../scripts/derive-zk-constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const config = JSON.parse(readFileSync(path.join(ROOT, "config.ipld.json"), "utf8"));

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const E2B_API_KEY = process.env.E2B_API_KEY || "";
const E2B_TEMPLATE_ID = process.env.E2B_TEMPLATE_ID || config.e2b_template_id;
const HYLE_NODE_URL = (process.env.HYLE_NODE_URL || config.hyle.node_url).replace(/\/$/, "");
const HYLE_EXPLORER_URL = (process.env.HYLE_EXPLORER_URL || config.hyle.explorer_url).replace(/\/$/, "");
const HYLE_CONTRACT_NAME = process.env.HYLE_CONTRACT_NAME || config.hyle.contract_name;
const SIMULATE = process.env.ZK_MESH_SIMULATE === "1";
const B2B_API_KEYS = new Set(
  (process.env.B2B_API_KEYS || "").split(",").map((key) => key.trim()).filter(Boolean),
);
const B2B_DAILY_QUOTA = Number(process.env.B2B_DAILY_QUOTA || 1000);

const AGENT_ID_HASH = BigInt(config.zk.agent_id_hash);
const ALLOWLIST = config.zk.allowlist.map((entry) => BigInt(entry));
const ALLOWLIST_ROOT = BigInt(config.zk.allowlist_root);
const PER_TX_CAP = BigInt(config.gainz.per_tx_cap);
const DAILY_CAP = BigInt(config.gainz.daily_cap);
const MAX_BODY_BYTES = 64 * 1024;

/** In-memory agent state. Production deployments can replace this Map with durable storage. */
const agentStates = new Map();
const tenantUsage = new Map();

function getState(agentKey) {
  const key = String(agentKey || config.zk.agent_id || "default");
  if (!agentStates.has(key)) {
    agentStates.set(key, { spent: 0n, nonce: 0n, updatedAt: new Date().toISOString() });
  }
  return agentStates.get(key);
}

function serializeState(key, state) {
  const commitment = stateDigest(state.spent, state.nonce, AGENT_ID_HASH);
  return {
    agent_id: key,
    spent_in_window: Number(state.spent),
    spentInWindow: Number(state.spent),
    remaining_daily: Number(DAILY_CAP - state.spent),
    remainingDaily: Number(DAILY_CAP - state.spent),
    nonce: Number(state.nonce),
    state_commitment: `0x${commitment.toString(16).padStart(64, "0")}`,
    stateCommitment: commitment.toString(),
    updatedAt: state.updatedAt,
  };
}

function findRecipient(body) {
  if (typeof body.recipient === "string" && body.recipient.trim()) {
    const recipient = config.zk.recipients.find((item) => item.name === body.recipient.trim());
    if (!recipient) return null;
    return { ...recipient, hi: BigInt(recipient.hi), lo: BigInt(recipient.lo), digest: BigInt(recipient.digest) };
  }
  if (body.recipient_hi !== undefined || body.recipient_lo !== undefined) {
    try {
      const hi = BigInt(body.recipient_hi ?? 0);
      const lo = BigInt(body.recipient_lo ?? 0);
      const digest = poseidon3([hi, lo, ZK_MESH_DOMAIN]);
      if (hi < 0n || lo < 0n) return null;
      return { name: body.recipient_name || "custom", hi, lo, digest };
    } catch {
      return null;
    }
  }
  return null;
}

/** Deterministic GAINZ pre-flight. No E2B sandbox is created when this rejects. */
function preflight(body, state) {
  let txAmount;
  try {
    txAmount = BigInt(body.tx_amount ?? body.amount ?? 0);
  } catch {
    return { ok: false, rule: "format", error: "tx_amount must be an integer" };
  }
  if (typeof txAmount !== "bigint" || txAmount <= 0n) {
    return { ok: false, rule: "1", error: "GAINZ rule #1: tx_amount must be > 0" };
  }
  if (txAmount > PER_TX_CAP) {
    return { ok: false, rule: "1", error: `GAINZ rule #1: tx_amount exceeds per_tx_cap (${PER_TX_CAP})` };
  }
  const recipient = findRecipient(body);
  if (!recipient) {
    return { ok: false, rule: "6", error: "GAINZ rule #6: recipient is missing or malformed" };
  }
  if (!ALLOWLIST.some((entry) => entry === recipient.digest)) {
    return { ok: false, rule: "6", error: "GAINZ rule #6: recipient is not in the allowlist" };
  }
  if (state.spent + txAmount > DAILY_CAP) {
    return {
      ok: false,
      rule: "8",
      error: `GAINZ rule #8: spent_in_window + tx_amount exceeds daily_cap (${DAILY_CAP})`,
    };
  }
  return { ok: true, txAmount, recipient };
}

function checkTenant(req) {
  if (B2B_API_KEYS.size === 0) return { ok: true, tenant: "public-local" };
  const supplied = String(req.headers["x-api-key"] || "");
  if (!B2B_API_KEYS.has(supplied)) return { ok: false, error: "invalid API key" };
  const today = new Date().toISOString().slice(0, 10);
  const current = tenantUsage.get(supplied);
  const used = current && current.day === today ? current.count : 0;
  if (used >= B2B_DAILY_QUOTA) return { ok: false, error: "tenant daily quota exceeded" };
  tenantUsage.set(supplied, { day: today, count: used + 1 });
  return { ok: true, tenant: `key-${supplied.slice(-4)}` };
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, x-api-key",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function networkState(agentKey = config.zk.agent_id) {
  const state = getState(agentKey);
  return {
    schema: "zk-mesh-gainz/network-state/v1",
    network: config.network,
    gateway_url: config.gateway_url,
    e2b_template_id: E2B_TEMPLATE_ID,
    hyle: {
      node_url: HYLE_NODE_URL,
      explorer_url: HYLE_EXPLORER_URL,
      contract_name: HYLE_CONTRACT_NAME,
    },
    agent: serializeState(agentKey, state),
    policy: {
      unit: config.gainz.unit,
      decimals: config.gainz.decimals,
      per_tx_cap: Number(PER_TX_CAP),
      daily_cap: Number(DAILY_CAP),
      window_model: config.gainz.window_model,
      allowlist: config.zk.recipients.map((item) => item.name),
    },
    zk: {
      circuit: config.zk.circuit,
      agent_id_hash: config.zk.agent_id_hash,
      allowlist_root: config.zk.allowlist_root,
      initialStateDigest: BigInt(config.hyle.initial_state_digest_decimal).toString(),
    },
    mode: E2B_API_KEY || SIMULATE ? (SIMULATE ? "simulation" : "e2b") : "unconfigured",
  };
}

async function proveInSandbox(proverInput) {
  if (SIMULATE) {
    return {
      ok: true,
      microvm_id: "simulated-no-e2b-key",
      hyle_tx_hash: `sim-${Date.now().toString(16)}`,
      hyle_explorer_url: "",
      proof_bytes: 0,
      simulated: true,
    };
  }
  if (!E2B_API_KEY) {
    throw new Error("E2B_API_KEY is not set in the gateway environment");
  }
  const encoded = Buffer.from(JSON.stringify(proverInput), "utf8").toString("base64");
  let sandbox;
  try {
    sandbox = await Sandbox.create(E2B_TEMPLATE_ID, {
      apiKey: E2B_API_KEY,
      timeoutMs: 60_000,
      metadata: { service: "zk-mesh-gainz", circuit: config.zk.circuit },
    });
    let command;
    try {
      command = await sandbox.commands.run(
        `python3 ${config.e2b.prove_script}`,
        {
          cwd: "/opt/zk-mesh",
          envs: {
            ZK_INPUT_B64: encoded,
            ZK_CIRCUIT_DIR: config.e2b.circuit_dir,
            HYLE_NODE_URL,
            HYLE_CONTRACT_NAME,
            HYLE_EXPLORER_URL,
            E2B_SANDBOX_ID: sandbox.sandboxId,
          },
          timeoutMs: 45_000,
        },
      );
    } catch (error) {
      if (error && error.result) command = error.result;
      else throw error;
    }
    const lines = String(command.stdout || "").trim().split(/\r?\n/).filter(Boolean);
    let parsed;
    try {
      parsed = JSON.parse(lines[lines.length - 1]);
    } catch {
      parsed = null;
    }
    if (command.exitCode !== 0) {
      throw new Error(parsed && parsed.error ? parsed.error : `prover exited ${command.exitCode}: ${(command.stderr || command.stdout || "").slice(-700)}`);
    }
    if (!parsed) throw new Error("prover returned invalid JSON");
    if (!parsed.ok) throw new Error(parsed.error || "prover returned an error");
    return {
      ...parsed,
      microvm_id: parsed.microvm_id && parsed.microvm_id !== "e2b-sandbox"
        ? parsed.microvm_id
        : sandbox.sandboxId,
    };
  } finally {
    if (sandbox) {
      try {
        await sandbox.kill();
      } catch (killError) {
        console.error("[gateway] sandbox.kill failed", killError);
      }
    }
  }
}

async function handleTransfer(req, res) {
  const tenant = checkTenant(req);
  if (!tenant.ok) return json(res, 401, { ok: false, error: tenant.error });

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    return json(res, 400, { ok: false, error: error.message });
  }

  const agentKey = String(body.agent_id || config.zk.agent_id || "default");
  const state = getState(agentKey);
  const guard = preflight(body, state);
  if (!guard.ok) {
    return json(res, 403, { ok: false, stage: "preflight", rule: guard.rule, error: guard.error });
  }

  // Reserve the state transition synchronously. This keeps the reserve step
  // atomic across concurrent HTTP requests in this Node process.
  const previous = { spent: state.spent, nonce: state.nonce, updatedAt: state.updatedAt };
  const spent = state.spent;
  const nonce = state.nonce;
  const nextSpent = spent + guard.txAmount;
  const stateCommitment = stateDigest(spent, nonce, AGENT_ID_HASH);
  const nextStateCommitment = stateDigest(nextSpent, nonce + 1n, AGENT_ID_HASH);
  state.spent = nextSpent;
  state.nonce = nonce + 1n;
  state.updatedAt = new Date().toISOString();

  const proverInput = {
    agent_id_hash: AGENT_ID_HASH.toString(),
    allowlist_root: ALLOWLIST_ROOT.toString(),
    state_commitment: stateCommitment.toString(),
    next_state_commitment: nextStateCommitment.toString(),
    spent_in_window: Number(spent),
    tx_amount: Number(guard.txAmount),
    per_tx_cap: Number(PER_TX_CAP),
    daily_cap: Number(DAILY_CAP),
    nonce: Number(nonce),
    recipient_hi: guard.recipient.hi.toString(),
    recipient_lo: guard.recipient.lo.toString(),
    recipient_digest: guard.recipient.digest.toString(),
    allowlist: ALLOWLIST.map((entry) => entry.toString()),
  };

  const startedAt = Date.now();
  try {
    const proof = await proveInSandbox(proverInput);
    return json(res, 200, {
      ok: true,
      tenant: tenant.tenant,
      microvm_id: proof.microvm_id,
      hyle_tx_hash: proof.hyle_tx_hash || "",
      hyle_explorer_url: proof.hyle_explorer_url || "",
      state_commitment: `0x${stateCommitment.toString(16).padStart(64, "0")}`,
      next_state_commitment: `0x${nextStateCommitment.toString(16).padStart(64, "0")}`,
      spent_in_window: Number(spent),
      next_spent_in_window: Number(nextSpent),
      nonce: Number(nonce),
      next_nonce: Number(nonce + 1n),
      recipient: guard.recipient.name,
      tx_amount: Number(guard.txAmount),
      proof_bytes: proof.proof_bytes ?? 0,
      simulated: proof.simulated === true,
      elapsed_ms: Date.now() - startedAt,
      agent: serializeState(agentKey, state),
    });
  } catch (error) {
    // Roll back only when no later request has already advanced this state.
    if (state.nonce === nonce + 1n && state.spent === nextSpent) {
      state.spent = previous.spent;
      state.nonce = previous.nonce;
      state.updatedAt = previous.updatedAt;
    }
    return json(res, 502, {
      ok: false,
      stage: "e2b",
      error: error instanceof Error ? error.message : String(error),
      elapsed_ms: Date.now() - startedAt,
    });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type, x-api-key",
        "access-control-allow-methods": "GET, POST, OPTIONS",
      });
      return res.end();
    }
    if (req.method === "GET" && url.pathname === "/health") {
      return json(res, 200, {
        ok: true,
        service: "zk-mesh-gainz-b2b-gateway",
        mode: SIMULATE ? "simulation" : E2B_API_KEY ? "e2b" : "unconfigured",
      });
    }
    if ((req.method === "GET" || req.method === "POST") && url.pathname === "/v1/network-state") {
      const agentKey = url.searchParams.get("agent_id") || config.zk.agent_id;
      return json(res, 200, networkState(agentKey));
    }
    if (req.method === "POST" && url.pathname === "/v1/transfer") {
      return await handleTransfer(req, res);
    }
    if (req.method === "POST" && url.pathname === "/v1/vault/fetch") {
      return json(res, 501, {
        ok: false,
        error: "Nillion fetch is not wired on this gateway. Load the sealed blob with a Nillion client.",
      });
    }
    return json(res, 404, { ok: false, error: "not found" });
  } catch (error) {
    console.error("[gateway] request failed", error);
    if (!res.headersSent) {
      json(res, 500, { ok: false, error: error instanceof Error ? error.message : "internal error" });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(
    `[gateway] listening on http://${HOST}:${PORT} mode=${SIMULATE ? "simulation" : E2B_API_KEY ? "e2b" : "unconfigured"} template=${E2B_TEMPLATE_ID}`,
  );
});
