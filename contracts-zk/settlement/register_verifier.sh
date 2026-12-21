#!/usr/bin/env bash
# Compile policy_and_agent, derive the zero-spend Poseidon BN254 state digest,
# and register the agent_verifier contract on Hyle L1.
#
# Required tools: nargo, bb, node, curl, jq.
# Optional env: HYLE_NODE_URL, AGENT_ID_HASH, FORCE_REGISTER=1.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CIRCUIT_DIR="$ROOT/contracts-zk/noir-circuit"
SETTLEMENT_DIR="$ROOT/contracts-zk/settlement"
CONFIG="$ROOT/config.ipld.json"
CONTRACT_NAME="${HYLE_CONTRACT_NAME:-agent_verifier}"
HYLE_NODE_URL="${HYLE_NODE_URL:-http://127.0.0.1:4321}"
AGENT_ID_HASH="${AGENT_ID_HASH:-$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).zk.agent_id_hash)" "$CONFIG")}"

echo "[1/5] Compile Noir circuit"
(cd "$CIRCUIT_DIR" && nargo compile)

echo "[2/5] Generate Barretenberg UltraHonk verification key"
(cd "$CIRCUIT_DIR" && bb write_vk \
  -b target/policy_and_agent.json \
  -o target/vk \
  --oracle_hash keccak)

VK_PATH="$CIRCUIT_DIR/target/vk"
if [ ! -f "$VK_PATH" ] && [ -f "$CIRCUIT_DIR/target/vk.bin" ]; then
  VK_PATH="$CIRCUIT_DIR/target/vk.bin"
fi
if [ ! -f "$VK_PATH" ]; then
  echo "Verification key was not generated in $CIRCUIT_DIR/target" >&2
  exit 1
fi

echo "[3/5] Compute initial zero-spend state digest (spent_in_window = 0, nonce = 0)"
STATE_JSON="$(node "$SETTLEMENT_DIR/poseidon_state.mjs" "$AGENT_ID_HASH" 0 0)"
STATE_HEX="$(printf '%s' "$STATE_JSON" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).state_digest_hex))")"
echo "  state_digest = $STATE_HEX"

echo "[4/5] Check existing registration"
if curl -fsS "$HYLE_NODE_URL/v1/contract/$CONTRACT_NAME" >/dev/null 2>&1 && [ "${FORCE_REGISTER:-0}" != "1" ]; then
  echo "  $CONTRACT_NAME is already registered on $HYLE_NODE_URL; set FORCE_REGISTER=1 to repost."
  exit 0
fi

echo "[5/5] Register $CONTRACT_NAME on Hyle L1"
BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT
node "$SETTLEMENT_DIR/build_register_body.mjs" "$VK_PATH" "$STATE_HEX" "$CONTRACT_NAME" > "$BODY_FILE"
RESPONSE="$(curl -fsS -X POST "$HYLE_NODE_URL/v1/contract/register" \
  -H 'content-type: application/json' \
  --data-binary "@$BODY_FILE")"
echo "  response: $RESPONSE"
echo "Registered $CONTRACT_NAME with zero-spend state $STATE_HEX"
