# ZK-Mesh × GAINZ

Verifiable and confidential execution runtime for autonomous AI agent wallets.

GAINZ enforces the spending policy before compute is spent. An E2B microVM proves the unified Noir circuit (`policy_and_agent`) without revealing private caps or amounts. The proof is submitted to Hylé L1, and the Next.js console shows the microVM ID, the Poseidon BN254 state transition, and the settlement transaction.

## Repository map

| Path | Purpose |
| --- | --- |
| `config.ipld.json` | Public IPLD manifest: gateway, E2B template, Hylé contract, Poseidon constants, GAINZ caps. No secrets. |
| `docker-compose.yml`, `infra/i2pd/i2pd.conf` | Local stack: i2pd SAM bridge, Kubo IPFS, Hylé node on `:4321`, B2B gateway on `:8080`. |
| `contracts-zk/noir-circuit` | Unified Noir circuit: GAINZ rules #1, #6, #8 and atomic state commitments with built-in tests. |
| `contracts-zk/settlement` | Compile circuit, derive zero-spend Poseidon digest, register `agent_verifier` on Hylé. |
| `contracts-zk/billing` | `ProofPaymaster.sol` (Hyperlane `handle()` callback) and `AgentMarketplace.sol` (80/20 split). |
| `sandbox-e2b` | E2B Dockerfile with precompiled circuit/VK, plus the Python prover and Hylé submitter. |
| `client-bare` | Dependency-free Bare modules: vault fetch, I2P SAM tunnel, gateway client, E2E and 10-worker stress tests. |
| `orchestrator-hermes` | B2B quota gateway REST bridge (`/v1/network-state`, `/v1/transfer`) and Hermes MCP manifest. |
| `web` | GAINZ Next.js console with `/api/zk-mesh` and `ZkMeshStatusBadge`. |
| `scripts`, `.github/workflows/ci.yml` | Zero-`.env` audit, syntax checks, gateway test, Noir tests, Foundry build, web build. |

## Security rules

- **No `.env` files.** Credentials come from the process environment or Vercel encrypted environment variables, then are sealed in Nillion MPC and loaded into RAM only.
- `.gitignore` blocks `.env*` and `Prover.toml`.
- The gateway runs the GAINZ pre-flight guard **before** creating any E2B sandbox.
- The E2B microVM is always killed in `finally`.
- The E2B image precompiles the circuit and writes the Hylé verification key at build time.

## Local commands

```bash
npm install
npm run audit:zero-env
npm run check:js
npm run check:py
npm run test:gateway          # explicit simulation mode; no E2B credits used
npm run gateway               # http://127.0.0.1:8080
```

Noir, Barretenberg, Docker, and the E2B template are verified on Linux/CI, not on native Windows.

```bash
# Circuit tests and VK generation (Linux or CI)
cd contracts-zk/noir-circuit
nargo test
nargo compile
bb write_vk -b target/policy_and_agent.json -o target/vk --oracle_hash keccak

# Register the verifier on Hylé (clone Hylé stack first)
bash contracts-zk/settlement/register_verifier.sh

# Billing contracts
cd contracts-zk && forge build

# Web console
cd web && npm ci && npm run build
```

## E2B template

The installed E2B CLI is v2, so the old `e2b template build -f ...` command is removed. Build from the repository root:

```powershell
e2b template create web3-zk-agent -p . -d sandbox-e2b/e2b.Dockerfile
```

Set `E2B_API_KEY` only in your shell (or Vercel encrypted env). The built template ID is `uqmi203qw4f8bmk81rra` (`web3-zk-agent`) and is saved in `config.ipld.json` at `e2b_template_id`.

## Vercel deployment

Set these encrypted environment variables in the Vercel project for `web`:

- `E2B_API_KEY`
- `E2B_TEMPLATE_ID`
- `HYLE_NODE_URL` (HTTPS URL reachable from E2B cloud; localhost is not reachable from a cloud microVM)
- `HYLE_EXPLORER_URL`
- `CEREBRAS_API_KEY` only if the CEREBRAS step is enabled

Deploy from the `web` directory:

```bash
cd web
vercel --prod
```

Vercel functions are stateless. The authoritative spend state lives in the gateway (`/v1/network-state`, `/v1/transfer`); the web route performs a fresh zero-spend proof for the badge. Replace the gateway in-memory `Map` with durable storage before production traffic.
