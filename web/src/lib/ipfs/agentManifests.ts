/**
 * Agent manifests pinned on IPFS, addressed by agent id + project name under a
 * root CID pinned by the operator (`IPFS_AGENT_ROOT_CID`).
 *
 * Layout: ipfs://<root>/agents/<agentId>/<projectName>.json
 */
export interface AgentManifest {
  agent_id: string;
  project_name: string;
  ai_key: string | null;
  presence: "online" | "offline";
  last_seen_ms: number;
  metadata: Record<string, unknown>;
}

/** `CID/sub/path` for an agent manifest, or `null` when the root CID is unset. */
export function agentManifestPath(
  agentId: string,
  projectName: string,
): string | null {
  const root = process.env.IPFS_AGENT_ROOT_CID?.trim();
  if (!root) return null;
  const safe = (segment: string) => encodeURIComponent(segment).replace(/%2F/gi, "");
  return `${root}/agents/${safe(agentId)}/${safe(projectName)}.json`;
}
