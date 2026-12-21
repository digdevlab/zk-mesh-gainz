/** Gateway-only IPFS helpers: resolve a CID (or CID path) to JSON over HTTP. */

const DEFAULT_GATEWAY = "https://ipfs.io/ipfs/";

/** CID the reachability probe fetches, so "online" means content is servable
 * rather than "the host answered". The gateway root is useless for this:
 * Pinata answers `HEAD /ipfs/` with 400, which used to count as reachable.
 *
 * This is the canonical 12-byte "Hello World\n" file, pinned on every public
 * gateway for years. Override with `IPFS_PROBE_CID` to probe content you control.
 */
const DEFAULT_PROBE_CID = "QmT78zSuBmuS4z925WZfrqQ1qHaJ56DQaTfyMUF7F8ff5o";

function gatewayConfigured(): boolean {
  return !!(process.env.IPFS_GATEWAY_PRIMARY || process.env.IPFS_GATEWAY || process.env.IPFS_GATEWAY_FALLBACK);
}

/** Primary gateway base, or a sentinel that no gateway will serve when unset. */
function ipfsGatewayBase(): string {
  if (!gatewayConfigured()) return DEFAULT_GATEWAY + "(not-configured)";
  return normalizeGateway(process.env.IPFS_GATEWAY_PRIMARY ?? process.env.IPFS_GATEWAY ?? DEFAULT_GATEWAY);
}

function fallbackGatewayBase(): string {
  if (!gatewayConfigured()) return DEFAULT_GATEWAY + "(not-configured)";
  return normalizeGateway(process.env.IPFS_GATEWAY_FALLBACK ?? DEFAULT_GATEWAY);
}

/** Accept `https://host`, `https://host/` or `https://host/ipfs` and return `https://host/ipfs/`. */
function normalizeGateway(gateway: string): string {
  const trimmed = gateway.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/ipfs") ? `${trimmed}/` : `${trimmed}/ipfs/`;
}

/** The CID the reachability probe fetches; `IPFS_PROBE_CID` overrides the default. */
function probeCid(): string {
  return process.env.IPFS_PROBE_CID?.trim() || DEFAULT_PROBE_CID;
}

export interface IpfsResult {
  success: boolean;
  data: unknown;
  error: string | null;
  cid: string;
  /** HTTP status from the gateway, or `null` when the request never completed. */
  httpStatus: number | null;
}

/** A 404 from every gateway is the only proof the CID is genuinely absent. */
export function isNotFound(result: IpfsResult): boolean {
  return !result.success && result.httpStatus === 404;
}

/** Fetch JSON for a CID (or `CID/sub/path`) from the primary gateway, then the fallback. */
export async function ipfsFetch(
  cid: string,
  options: { timeoutMs?: number } = {},
): Promise<IpfsResult> {
  const primary = await tryGateway(cid, ipfsGatewayBase(), options.timeoutMs);
  if (primary.success) return primary;

  const fallbackBase = fallbackGatewayBase();
  if (fallbackBase === ipfsGatewayBase()) return primary;

  return tryGateway(cid, fallbackBase, options.timeoutMs);
}

async function tryGateway(
  cid: string,
  gatewayBase: string,
  timeoutMs = 8000,
): Promise<IpfsResult> {
  try {
    const response = await fetch(`${gatewayBase}${cid}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return {
        success: false,
        data: null,
        error: `Gateway responded ${response.status}: ${response.statusText}`,
        cid,
        httpStatus: response.status,
      };
    }
    return { success: true, data: await response.json(), error: null, cid, httpStatus: response.status };
  } catch (err) {
    return {
      success: false,
      data: null,
      error: err instanceof Error ? err.message : "Unknown IPFS gateway error",
      cid,
      httpStatus: null,
    };
  }
}

export interface GatewayAttempt {
  gateway: string;
  reachable: boolean;
  /** HTTP status, or `null` when the request never completed. */
  httpStatus: number | null;
  error: string | null;
}

export interface GatewayProbe {
  reachable: boolean;
  /** The gateway is up but refusing requests (HTTP 429). */
  rateLimited: boolean;
  /** The gateway that actually served the probe CID, or the primary when none did. */
  gateway: string;
  /** The CID the probe requested. */
  probeCid: string;
  latencyMs: number;
  httpStatus: number | null;
  error: string | null;
  attempts: GatewayAttempt[];
}

/** True once the response yields at least one byte; a 2xx with an empty body does not count. */
async function hasContent(response: Response): Promise<boolean> {
  const reader = response.body?.getReader();
  if (!reader) return false;
  try {
    const { value } = await reader.read();
    return !!value && value.byteLength > 0;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/**
 * Probe the configured gateway, then the fallback, by fetching a real CID.
 * A gateway only counts as reachable when it returns 2xx *and* actual content;
 * 4xx/5xx answers (including the bare-root 400) mean the badge stays honest.
 */
export async function ipfsGatewayReachable(timeoutMs = 8000): Promise<GatewayProbe> {
  const started = Date.now();
  const cid = probeCid();

  if (!gatewayConfigured()) {
    return {
      reachable: false,
      rateLimited: false,
      gateway: "not-configured",
      probeCid: cid,
      latencyMs: Date.now() - started,
      httpStatus: null,
      error: null,
      attempts: [],
    };
  }

  const candidateGateways = [...new Set([ipfsGatewayBase(), fallbackGatewayBase()])];
  const attempts: GatewayAttempt[] = [];

  for (const gateway of candidateGateways) {
    try {
      const response = await fetch(`${gateway}${cid}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const httpStatus = response.status;

      if (response.ok) {
        const served = await hasContent(response);
        attempts.push({
          gateway,
          reachable: served,
          httpStatus,
          error: served ? null : "gateway answered without content",
        });
        if (served) {
          return {
            reachable: true,
            rateLimited: false,
            gateway,
            probeCid: cid,
            latencyMs: Date.now() - started,
            httpStatus,
            error: null,
            attempts,
          };
        }
        continue; // 2xx but no bytes: not servable, try the next gateway
      }

      attempts.push({ gateway, reachable: false, httpStatus, error: `gateway responded ${httpStatus}` });
    } catch (err) {
      attempts.push({
        gateway,
        reachable: false,
        httpStatus: null,
        error: err instanceof Error ? err.message : "gateway unreachable",
      });
    }
  }

  return {
    reachable: false,
    rateLimited: attempts.some((attempt) => attempt.httpStatus === 429),
    gateway: candidateGateways[0],
    probeCid: cid,
    latencyMs: Date.now() - started,
    httpStatus: attempts[attempts.length - 1]?.httpStatus ?? null,
    error: attempts.map((attempt) => `${attempt.gateway}: ${attempt.error}`).join("; "),
    attempts,
  };
}
