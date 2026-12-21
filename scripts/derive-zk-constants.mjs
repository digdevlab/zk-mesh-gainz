// Derive public ZK-Mesh x GAINZ constants with the same Poseidon BN254
// functions used by the Noir circuit. No secrets are read or written here.
import { poseidon3, poseidon4 } from "poseidon-lite";

export const ZK_MESH_DOMAIN = 0x5a4b4d455348n; // "ZKMESH"
export const GAINZ_STATE_DOMAIN = 0x4741494e5an; // "GAINZ"
export const AGENT_ID = "agent@zk-mesh.local";
export const ALLOWED_RECIPIENTS = [
  "api.provider.agent",
  "compute.provider.agent",
  "storage.provider.agent",
  "data.provider.agent",
];

export function recipientFields(text) {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length === 0 || bytes.length > 32) {
    throw new Error("recipient must encode to 1..32 UTF-8 bytes");
  }
  const hiBytes = bytes.subarray(0, 16);
  const loBytes = bytes.subarray(16, 32);
  const hi = BigInt(`0x${hiBytes.toString("hex") || "0"}`);
  const lo = BigInt(`0x${loBytes.toString("hex") || "0"}`);
  return { hi, lo };
}

export function recipientDigest(text) {
  const { hi, lo } = recipientFields(text);
  return poseidon3([hi, lo, ZK_MESH_DOMAIN]);
}

export function stateDigest(spent, nonce, agentIdHash) {
  return poseidon4([BigInt(spent), BigInt(nonce), BigInt(agentIdHash), GAINZ_STATE_DOMAIN]);
}

export function deriveConstants() {
  const agentFields = recipientFields(AGENT_ID);
  const agentIdHash = poseidon3([agentFields.hi, agentFields.lo, ZK_MESH_DOMAIN]);
  const allowlist = ALLOWED_RECIPIENTS.map(recipientDigest);
  const allowlistRoot = poseidon4(allowlist);
  const initialStateDigest = stateDigest(0n, 0n, agentIdHash);
  return {
    domain: ZK_MESH_DOMAIN.toString(),
    stateDomain: GAINZ_STATE_DOMAIN.toString(),
    agentId: AGENT_ID,
    agentIdHash: agentIdHash.toString(),
    allowlistRoot: allowlistRoot.toString(),
    allowlist: allowlist.map((entry) => entry.toString()),
    initialStateDigest: initialStateDigest.toString(),
    initialStateDigestHex: `0x${initialStateDigest.toString(16).padStart(64, "0")}`,
    recipients: ALLOWED_RECIPIENTS.map((name) => {
      const fields = recipientFields(name);
      return {
        name,
        hi: fields.hi.toString(),
        lo: fields.lo.toString(),
        digest: recipientDigest(name).toString(),
      };
    }),
  };
}

if (process.argv[1] && process.argv[1].endsWith("derive-zk-constants.mjs")) {
  console.log(JSON.stringify(deriveConstants(), null, 2));
}
