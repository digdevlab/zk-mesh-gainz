import { ipfsFetch, ipfsGatewayReachable, isNotFound, type GatewayProbe } from "@/lib/ipfsFetch";
import { agentManifestPath, type AgentManifest } from "@/lib/ipfs/agentManifests";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Short, secret-free label for the gateway that answered the probe. */
function gatewayLabel(gateway: string): string {
  if (gateway === "not-configured") return gateway;
  if (gateway.includes("ipfs.io")) return "ipfs.io (default)";
  return `${gateway.split("/").slice(0, 3).join("/")}...`;
}

/** Map a probe result onto the badge states the client understands. */
function gatewayStatus(probe: GatewayProbe): string {
  if (probe.reachable) return "gateway-reachable";
  if (probe.rateLimited) return "gateway-rate-limited";
  if (probe.gateway === "not-configured") return "gateway-not-configured";
  return "gateway-unreachable";
}

/**
 * `?cid=<cid>`                     verify a single CID resolves
 * `?agentId=<id>&projectName=<p>`  resolve an agent manifest under IPFS_AGENT_ROOT_CID
 * neither                          probe gateway reachability
 */
export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const cid = searchParams.get("cid");
  const cids = searchParams.getAll("cids").filter((c) => c.trim());
  const agentId = searchParams.get("agentId");
  const projectName = searchParams.get("projectName");

  // Batch CID mode: accept ?cids=bafyreib1,bafyreib2 (max 10)
  if (cids.length > 0 && !cid) {
    // Split combined values by comma and trim
    const allCids = cids.flatMap((c) => c.split(',').map((s) => s.trim()).filter((s) => s));
    const CID_LIST_MAX = 10;
    if (allCids.length > CID_LIST_MAX) {
      return json(
        {
          error: `Maximum ${CID_LIST_MAX} CIDs allowed per batch request.`,
        },
        400,
      );
    }
    const results = await Promise.all(
      allCids.map(async (c) => {
        const result = await ipfsFetch(c);
        if (result.success) {
          return {
            cid: result.cid,
            success: true,
            resolvable: true,
            data: result.data,
          };
        }
        // Only a 404 from the gateway proves absence
        if (isNotFound(result)) {
          return {
            cid: result.cid,
            success: false,
            resolvable: false,
            error: "CID not found on the gateway",
          };
        }
        // Not an API failure: the request worked, the gateway just could not answer
        return {
          cid: result.cid,
          success: false,
          resolvable: null,
          error: result.error ?? "gateway did not answer",
        };
      }),
    );
    return json(results);
  }

  if (cid) {
    const result = await ipfsFetch(cid);
    if (result.success) {
      return json({ success: true, resolvable: true, cid: result.cid, data: result.data });
    }
    // Only a 404 from the gateway proves absence; a 429/5xx/timeout is inconclusive
    // and must not be shown as "not pinned".
    if (isNotFound(result)) {
      return json({
        success: false,
        resolvable: false,
        cid: result.cid,
        error: "CID not found on the gateway",
      });
    }
    // Not an API failure: the request worked, the gateway just could not answer.
    return json({
      success: false,
      resolvable: null,
      cid: result.cid,
      error: result.error ?? "gateway did not answer",
    });
  }

  if (agentId && projectName) {
    const path = agentManifestPath(agentId, projectName);
    if (!path) {
      return json(
        {
          success: false,
          resolvable: false,
          agentId,
          projectName,
          error:
            "IPFS_AGENT_ROOT_CID is not configured, so agent manifests cannot be resolved yet.",
        },
        503,
      );
    }

    const result = await ipfsFetch(path);
    if (!result.success) {
      return json({
        success: false,
        resolvable: false,
        agentId,
        projectName,
        error: result.error ?? "agent manifest not found on IPFS",
      });
    }

    const manifest = result.data as AgentManifest;
    return json({
      success: true,
      resolvable: true,
      agentId,
      projectName,
      presence: manifest?.presence ?? null,
      data: manifest,
    });
  }

  const probe = await ipfsGatewayReachable();
  // An unconfigured gateway is a configuration state, not a server error.
  const statusCode = probe.reachable || probe.gateway === "not-configured" ? 200 : 502;
  return json(
    {
      status: gatewayStatus(probe),
      gateway: probe.gateway,
      gatewayLabel: gatewayLabel(probe.gateway),
      probeCid: probe.probeCid,
      httpStatus: probe.httpStatus,
      latencyMs: probe.latencyMs,
      ...(probe.error ? { error: probe.error } : {}),
      attempts: probe.attempts,
    },
    statusCode,
  );
}
