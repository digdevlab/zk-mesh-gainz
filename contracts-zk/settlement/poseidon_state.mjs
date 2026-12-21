// Compute the initial zero-spend state digest for Hyle registration.
// Usage: node poseidon_state.mjs <agent_id_hash> <spent> <nonce>
import { poseidon4 } from "poseidon-lite";

const STATE_DOMAIN = 0x4741494e5an; // "GAINZ"
const agentIdHash = BigInt(process.argv[2] ?? "0");
const spent = BigInt(process.argv[3] ?? "0");
const nonce = BigInt(process.argv[4] ?? "0");

if (agentIdHash <= 0n || spent < 0n || nonce < 0n) {
  throw new Error("invalid state inputs");
}

const digest = poseidon4([spent, nonce, agentIdHash, STATE_DOMAIN]);
const hex = digest.toString(16).padStart(64, "0");
const bytes = [];
for (let i = 0; i < 64; i += 2) {
  bytes.push(parseInt(hex.slice(i, i + 2), 16));
}

console.log(
  JSON.stringify({
    agent_id_hash: agentIdHash.toString(),
    spent_in_window: spent.toString(),
    nonce: nonce.toString(),
    state_digest_decimal: digest.toString(),
    state_digest_hex: `0x${hex}`,
    state_commitment_bytes: bytes,
  }),
);
