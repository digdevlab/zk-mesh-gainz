import { NextResponse } from "next/server";
import { Sandbox } from "@e2b/code-interpreter";
import {
  ZK,
  findRecipient,
  isAllowlisted,
  recipientDigest,
  stateDigest,
  toHex32,
} from "@/lib/zk-mesh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface ProverResult {
  ok?: boolean;
  error?: string;
  hyle_tx_hash?: string;
  hyle_explorer_url?: string;
  proof_bytes?: number;
}

interface ZkMeshRequest {
  tx_amount?: number | string;
  spent_in_window?: number | string;
  nonce?: number | string;
  recipient?: string;
  recipient_hi?: number | string;
  recipient_lo?: number | string;
}

function toBigInt(value: unknown, fallback = 0n): bigint | null {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return BigInt(value);
  }
  if (typeof value === "string") {
    if (!/^\d+$/.test(value)) return null;
    return BigInt(value);
  }
  if (typeof value === "bigint") {
    return value >= 0n ? value : null;
  }
  return null;
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    circuit: ZK.circuit,
    contractName: ZK.contractName,
    e2bTemplateId: process.env.E2B_TEMPLATE_ID || ZK.e2bTemplateId,
    allowlist: ZK.recipients.map((item) => item.name),
    perTxCap: ZK.perTxCap,
    dailyCap: ZK.dailyCap,
  });
}

export async function POST(request: Request) {
  let body: ZkMeshRequest;
  try {
    body = (await request.json()) as ZkMeshRequest;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
  }

  const txAmount = toBigInt(body.tx_amount);
  const spent = toBigInt(body.spent_in_window);
  const nonce = toBigInt(body.nonce);
  if (txAmount === null || spent === null || nonce === null) {
    return NextResponse.json(
      { ok: false, stage: "preflight", error: "tx_amount, spent_in_window, and nonce must be non-negative integers" },
      { status: 400 },
    );
  }

  // GAINZ pre-flight runs before any E2B sandbox is created.
  if (txAmount <= 0n) {
    return NextResponse.json(
      { ok: false, stage: "preflight", rule: "1", error: "GAINZ rule #1: tx_amount must be > 0" },
      { status: 403 },
    );
  }
  if (txAmount > BigInt(ZK.perTxCap)) {
    return NextResponse.json(
      { ok: false, stage: "preflight", rule: "1", error: `GAINZ rule #1: tx_amount exceeds per_tx_cap (${ZK.perTxCap})` },
      { status: 403 },
    );
  }
  if (spent + txAmount > BigInt(ZK.dailyCap)) {
    return NextResponse.json(
      { ok: false, stage: "preflight", rule: "8", error: `GAINZ rule #8: daily_cap (${ZK.dailyCap}) exceeded` },
      { status: 403 },
    );
  }

  let recipient: { name: string; hi: bigint; lo: bigint; digest: bigint } | null = null;
  if (typeof body.recipient === "string" && body.recipient.trim()) {
    const known = findRecipient(body.recipient.trim());
    if (known) {
      recipient = {
        name: known.name,
        hi: known.hi,
        lo: known.lo,
        digest: recipientDigest(known.hi, known.lo),
      };
    }
  } else if (body.recipient_hi !== undefined || body.recipient_lo !== undefined) {
    const hi = toBigInt(body.recipient_hi);
    const lo = toBigInt(body.recipient_lo);
    if (hi !== null && lo !== null) {
      recipient = { name: "custom", hi, lo, digest: recipientDigest(hi, lo) };
    }
  }
  if (!recipient || !isAllowlisted(recipient.digest)) {
    return NextResponse.json(
      { ok: false, stage: "preflight", rule: "6", error: "GAINZ rule #6: recipient is not in the allowlist" },
      { status: 403 },
    );
  }

  const stateCommitment = stateDigest(spent, nonce);
  const nextSpent = spent + txAmount;
  const nextStateCommitment = stateDigest(nextSpent, nonce + 1n);
  const basePayload = {
    ok: true,
    stage: "preflight",
    agent_id: ZK.agentId,
    recipient: recipient.name,
    tx_amount: Number(txAmount),
    spent_in_window: Number(spent),
    next_spent_in_window: Number(nextSpent),
    nonce: Number(nonce),
    next_nonce: Number(nonce + 1n),
    state_commitment: toHex32(stateCommitment),
    next_state_commitment: toHex32(nextStateCommitment),
  };

  if (process.env.ZK_MESH_SIMULATE === "1") {
    return NextResponse.json({
      ...basePayload,
      microvm_id: "simulated-e2b-sandbox",
      hyle_tx_hash: `sim-${Date.now().toString(16)}`,
      hyle_explorer_url: "",
      simulated: true,
    });
  }

  const apiKey = process.env.E2B_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        ...basePayload,
        ok: false,
        stage: "e2b",
        error: "E2B_API_KEY is not configured. Set it as a Vercel encrypted environment variable.",
      },
      { status: 503 },
    );
  }

  const templateId = process.env.E2B_TEMPLATE_ID || ZK.e2bTemplateId;
  const hyleNodeUrl = (process.env.HYLE_NODE_URL || ZK.hyleNodeUrl).replace(/\/$/, "");
  const hyleExplorerUrl = (process.env.HYLE_EXPLORER_URL || ZK.hyleExplorerUrl).replace(/\/$/, "");
  const proverInput = {
    agent_id_hash: ZK.agentIdHash.toString(),
    allowlist_root: ZK.allowlistRoot.toString(),
    state_commitment: stateCommitment.toString(),
    next_state_commitment: nextStateCommitment.toString(),
    spent_in_window: Number(spent),
    tx_amount: Number(txAmount),
    per_tx_cap: ZK.perTxCap,
    daily_cap: ZK.dailyCap,
    nonce: Number(nonce),
    recipient_hi: recipient.hi.toString(),
    recipient_lo: recipient.lo.toString(),
    recipient_digest: recipient.digest.toString(),
    allowlist: ZK.allowlist.map((entry) => entry.toString()),
  };
  const encodedInput = Buffer.from(JSON.stringify(proverInput), "utf8").toString("base64");

  let sandbox: Awaited<ReturnType<typeof Sandbox.create>> | undefined;
  try {
    sandbox = await Sandbox.create(templateId, {
      apiKey,
      timeoutMs: 55_000,
      metadata: { service: "zk-mesh-gainz", circuit: ZK.circuit },
    });
    let command: Awaited<ReturnType<typeof sandbox.commands.run>>;
    try {
      command = await sandbox.commands.run(`python3 ${ZK.proveScript}`, {
        cwd: "/opt/zk-mesh",
        envs: {
          ZK_INPUT_B64: encodedInput,
          ZK_CIRCUIT_DIR: ZK.circuitDir,
          HYLE_NODE_URL: hyleNodeUrl,
          HYLE_CONTRACT_NAME: ZK.contractName,
          HYLE_EXPLORER_URL: hyleExplorerUrl,
          E2B_SANDBOX_ID: sandbox.sandboxId,
        },
        timeoutMs: 45_000,
      });
    } catch (commandError) {
      const result = (commandError as { result?: typeof command }).result;
      if (!result) throw commandError;
      command = result;
    }
    const lines = String(command.stdout || "").trim().split(/\r?\n/).filter(Boolean);
    let parsed: ProverResult | null = null;
    try {
      parsed = JSON.parse(lines[lines.length - 1]) as ProverResult;
    } catch {
      parsed = null;
    }
    if (command.exitCode !== 0) {
      throw new Error(
        parsed && parsed.error
          ? parsed.error
          : `prover exited ${command.exitCode}: ${String(command.stderr || command.stdout || "").slice(-700)}`,
      );
    }
    if (!parsed) throw new Error("prover returned invalid JSON");
    if (!parsed.ok) throw new Error(parsed.error || "prover returned an error");
    return NextResponse.json({
      ...basePayload,
      microvm_id: sandbox.sandboxId,
      hyle_tx_hash: parsed.hyle_tx_hash || "",
      hyle_explorer_url:
        parsed.hyle_explorer_url ||
        (parsed.hyle_tx_hash ? `${hyleExplorerUrl}/explorer/transactions/${parsed.hyle_tx_hash}` : ""),
      proof_bytes: parsed.proof_bytes || 0,
      simulated: false,
    });
  } catch (error) {
    console.error("[zk-mesh] E2B proving failed", error);
    return NextResponse.json(
      {
        ...basePayload,
        ok: false,
        stage: "e2b",
        error: error instanceof Error ? error.message : "E2B proving failed",
      },
      { status: 502 },
    );
  } finally {
    if (sandbox) {
      try {
        await sandbox.kill();
      } catch (killError) {
        console.error("[zk-mesh] sandbox.kill failed", killError);
      }
    }
  }
}
