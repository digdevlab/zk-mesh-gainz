# ZK-Mesh x GAINZ E2B microVM image.
# Build from the repository root so COPY paths resolve:
#   e2b template create web3-zk-agent -p . -d sandbox-e2b/e2b.Dockerfile
FROM e2bdev/code-interpreter:latest

USER root

ARG NOIR_VERSION=1.0.0-beta.0
ARG BB_VERSION=0.63.1
ARG CEREBRAS_NPM_PACKAGE=@number0/iroh

ENV DEBIAN_FRONTEND=noninteractive \
    HOME=/root \
    PATH="/root/.nargo/bin:/root/.bb:/usr/local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    ZK_CIRCUIT_DIR=/opt/zk-mesh/noir-circuit \
    HYLE_CONTRACT_NAME=agent_verifier

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      git \
      jq \
      python3-pip \
      build-essential \
      libc++1 \
      libc++abi1 \
    && rm -rf /var/lib/apt/lists/*

# The base image already ships Node 20 from NodeSource; ensure npm is usable
# without installing Debian's conflicting npm package.
RUN node --version && (npm --version || (corepack enable && corepack prepare npm@10.9.2 --activate && npm --version))

# Noir compiler (pinned because std::hash::poseidon::bn254 is in 1.0.0-beta.0).
RUN curl -L --fail https://raw.githubusercontent.com/noir-lang/noirup/main/install | bash \
    && export PATH="/root/.nargo/bin:${PATH}" \
    && /root/.nargo/bin/noirup -v "${NOIR_VERSION}" \
    && /root/.nargo/bin/nargo --version

# Barretenberg prover / UltraHonk backend, pinned to the matching BB release.
RUN curl -L --fail https://raw.githubusercontent.com/AztecProtocol/aztec-packages/master/barretenberg/bbup/install | bash \
    && export PATH="/root/.bb:${PATH}" \
    && /root/.bb/bbup -v "${BB_VERSION}" \
    && /root/.bb/bb --version

# Bare-compatible Iroh networking package and the current Nillion Python client.
# NOTE: the legacy pip name py-nillion-client no longer resolves on PyPI;
# the maintained package is nillion-client (import name: nillion_client).
RUN npm install -g "${CEREBRAS_NPM_PACKAGE}" \
    && (pip install --no-cache-dir --break-system-packages nillion-client \
        || pip install --no-cache-dir nillion-client) \
    && python3 -c "import nillion_client; print('nillion-client ready')"

WORKDIR /opt/zk-mesh

COPY contracts-zk/noir-circuit /opt/zk-mesh/noir-circuit
COPY sandbox-e2b/scripts /opt/zk-mesh/scripts

RUN chmod +x /opt/zk-mesh/scripts/prove_and_submit.py

# Pre-compile the unified circuit and pre-generate the Hyle verification key
# so runtime proving only executes the witness and replays the fixed key.
RUN export PATH="/root/.nargo/bin:/root/.bb:${PATH}" \
    && cd /opt/zk-mesh/noir-circuit \
    && /root/.nargo/bin/nargo compile \
    && test -f target/policy_and_agent.json \
    && /root/.bb/bb write_vk -b target/policy_and_agent.json -o target/vk --oracle_hash keccak \
    && (test -f target/vk || test -f target/vk.bin) \
    && rm -f Prover.toml \
    && ls -lh target/policy_and_agent.json target/vk*

# Keep the code-interpreter startup command from the E2B base image.
