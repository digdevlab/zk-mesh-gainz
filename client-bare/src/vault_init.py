#!/usr/bin/env python3
"""Seal ZK-Mesh credentials into Nillion MPC as SecretBlob values.

Secrets arrive through stdin JSON and never touch disk. Only the Nillion
store id is printed, so it can be pinned into config.ipld.json.

Environment (provided by the shell / Vercel env, never a .env file):
  NILLION_NETWORK                  devnet or testnet (default: devnet)
  NILLION_NILCHAIN_PRIVATE_KEY     hex private key for the NilChain payer
  NILLION_TTL_DAYS                 optional retention window (default: 30)

Example:
  printf '%s' '{"E2B_API_KEY":"...","CEREBRAS_API_KEY":"...","AGENT_SALT":"..."}' \\
    | python client-bare/src/vault_init.py
"""
from __future__ import annotations

import asyncio
import json
import os
import sys


async def store_with_modern_client(secrets: dict[str, str]) -> str:
    from nillion_client import (  # type: ignore
        Network,
        NilChainPayer,
        NilChainPrivateKey,
        Permissions,
        PrivateKey,
        SecretBlob,
        VmClient,
    )

    network_name = os.environ.get("NILLION_NETWORK", "devnet")
    network = Network.from_config(network_name)
    payer_key_hex = os.environ.get("NILLION_NILCHAIN_PRIVATE_KEY", "").strip()
    if not payer_key_hex:
        raise RuntimeError("NILLION_NILCHAIN_PRIVATE_KEY is required to pay Nillion storage fees")
    payer = NilChainPayer(
        network,
        wallet_private_key=NilChainPrivateKey(bytes.fromhex(payer_key_hex)),
        gas_limit=10_000_000,
    )
    client = await VmClient.create(PrivateKey(), network, payer)
    try:
        values = {
            name: SecretBlob(bytearray(value.encode("utf-8")))
            for name, value in secrets.items()
        }
        permissions = Permissions.defaults_for_user(client.user_id)
        ttl_days = int(os.environ.get("NILLION_TTL_DAYS", "30"))
        store_id = await client.store_values(
            values, ttl_days=ttl_days, permissions=permissions
        ).invoke()
        return str(store_id)
    finally:
        close = getattr(client, "close", None)
        if callable(close):
            close()


def parse_secrets(raw: str) -> dict[str, str]:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise SystemExit(f"invalid secret JSON: {exc}")
    if not isinstance(payload, dict) or not payload:
        raise SystemExit("stdin must be a non-empty JSON object of secret names to values")
    secrets: dict[str, str] = {}
    for name, value in payload.items():
        if not isinstance(name, str) or not isinstance(value, (str, int, float)):
            raise SystemExit(f"secret {name!r} must be a string, number, or boolean value")
        secrets[name] = str(value)
    return secrets


def main() -> None:
    secrets = parse_secrets(sys.stdin.read())
    try:
        import nillion_client  # noqa: F401
    except ImportError as exc:
        raise SystemExit(
            "nillion_client is not installed. Install it with: pip install nillion-client "
            "(the E2B image also installs py-nillion-client for legacy jobs)."
        ) from exc

    try:
        store_id = asyncio.run(store_with_modern_client(secrets))
    except Exception as exc:  # surface a short error without echoing secrets
        print(json.dumps({"ok": False, "error": f"Nillion store failed: {exc}"}))
        raise SystemExit(1) from None

    # Only the opaque store id and names leave this process.
    print(json.dumps({"ok": True, "store_id": store_id, "names": sorted(secrets.keys())}))


if __name__ == "__main__":
    main()
