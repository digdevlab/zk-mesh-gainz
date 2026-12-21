import { poseidon3, poseidon4 } from "poseidon-lite";

/**
 * Public ZK-Mesh x GAINZ constants. No secrets live here: the caps and
 * allowlist are public policy inputs; per-agent spend and salts stay private
 * inside the prover payload and E2B microVM.
 */
export const ZK_MESH_DOMAIN = 0x5a4b4d455348n; // "ZKMESH"
export const GAINZ_STATE_DOMAIN = 0x4741494e5an; // "GAINZ"

export const ZK = {
  circuit: "policy_and_agent",
  contractName: "agent_verifier",
  agentId: "agent@zk-mesh.local",
  agentIdHash: 10314810555966255474302643281070457031258820468414785599547663890049024501561n,
  allowlistRoot: 4302200135564283493478047513479818750777177077433621810563986226904013298602n,
  allowlist: [
    10181912920448387368299290189324002613433373937396017770129085142478061054654n,
    10978368972369777108440998832924292047283185966469743522033242196235356340024n,
    7672755026892342971874507233645086321413509251760276592002749042158200521360n,
    4737334287941956802830769426863432408510352380436379141123414602508478414316n,
  ],
  perTxCap: 5_000_000,
  dailyCap: 10_000_000,
  e2bTemplateId: "uqmi203qw4f8bmk81rra",
  proveScript: "/opt/zk-mesh/scripts/prove_and_submit.py",
  circuitDir: "/opt/zk-mesh/noir-circuit",
  hyleNodeUrl: "http://127.0.0.1:4321",
  hyleExplorerUrl: "http://127.0.0.1:4321",
  recipients: [
    {
      name: "api.provider.agent",
      hi: 129518786171597264458035165264642926437n,
      lo: 28276n,
    },
    {
      name: "compute.provider.agent",
      hi: 132172136226555496273766133271439369586n,
      lo: 50995881406068n,
    },
    {
      name: "storage.provider.agent",
      hi: 153465786360476940478157330245394654578n,
      lo: 50995881406068n,
    },
    {
      name: "data.provider.agent",
      hi: 133428812832787503597236900933003010407n,
      lo: 6647412n,
    },
  ],
} as const;

export function recipientDigest(hi: bigint, lo: bigint): bigint {
  return BigInt(poseidon3([hi, lo, ZK_MESH_DOMAIN]));
}

export function stateDigest(spent: bigint, nonce: bigint, agentIdHash: bigint = ZK.agentIdHash): bigint {
  return BigInt(poseidon4([spent, nonce, agentIdHash, GAINZ_STATE_DOMAIN]));
}

export function toHex32(value: bigint): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

export function findRecipient(name: string) {
  return ZK.recipients.find((item) => item.name === name);
}

export function isAllowlisted(digest: bigint): boolean {
  return ZK.allowlist.some((entry) => entry === digest);
}
