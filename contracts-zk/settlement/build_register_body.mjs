// Build the JSON body for POST /v1/contract/register.
// Usage: node build_register_body.mjs <vk_path> <state_hex> <contract_name>
import { readFileSync } from "node:fs";

const [vkPath, stateHex, contractName = "agent_verifier"] = process.argv.slice(2);
if (!vkPath || !stateHex) {
  throw new Error("usage: build_register_body.mjs <vk_path> <state_hex> <contract_name>");
}

const cleanHex = stateHex.replace(/^0x/, "").padStart(64, "0");
if (!/^[0-9a-f]{64}$/i.test(cleanHex)) {
  throw new Error("state_hex must be a 32-byte hex value");
}
const stateBytes = [];
for (let i = 0; i < cleanHex.length; i += 2) {
  stateBytes.push(parseInt(cleanHex.slice(i, i + 2), 16));
}

const vk = readFileSync(vkPath);
const body = {
  contract_name: contractName,
  verifier: "noir",
  program_id: Array.from(vk),
  state_commitment: stateBytes,
};
process.stdout.write(JSON.stringify(body));
