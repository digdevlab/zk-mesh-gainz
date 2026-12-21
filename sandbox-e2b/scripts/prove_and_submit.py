#!/usr/bin/env python3
"""Generate a GAINZ policy proof inside an E2B microVM and submit it to Hyle L1.

Input is a single JSON object, read from ZK_INPUT_B64 (erased from the process
environment immediately after decoding) or from stdin. The script writes a
temporary Prover.toml, runs nargo execute + bb prove, submits the proof through
POST /v1/tx/send/proof, and removes all temporary proving material in finally.
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

CIRCUIT_DIR = Path(os.environ.get("ZK_CIRCUIT_DIR", "/opt/zk-mesh/noir-circuit"))
CIRCUIT_NAME = "policy_and_agent"
ORACLE_HASH = os.environ.get("ZK_ORACLE_HASH", "keccak")
HYLE_NODE_URL = os.environ.get("HYLE_NODE_URL", "http://127.0.0.1:4321").rstrip("/")
HYLE_CONTRACT = os.environ.get("HYLE_CONTRACT_NAME", "agent_verifier")


def fail(message: str) -> "NoReturn":
    print(json.dumps({"ok": False, "error": message}), file=sys.stdout)
    raise SystemExit(2)


def load_input() -> dict:
    encoded = os.environ.pop("ZK_INPUT_B64", None)
    if encoded:
        raw = base64.b64decode(encoded).decode("utf-8")
    else:
        raw = sys.stdin.read()
    if not raw.strip():
        fail("empty prover input")
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        fail(f"invalid JSON input: {exc}")
    if not isinstance(payload, dict):
        fail("prover input must be a JSON object")
    return payload


def as_int(value, name: str) -> int:
    try:
        result = int(value)
    except (TypeError, ValueError):
        fail(f"{name} must be an integer")
    return result


def preflight(data: dict) -> dict:
    """Deterministic GAINZ guard. Runs before any compiler or prover process."""
    normalized = {
        "agent_id_hash": as_int(data.get("agent_id_hash"), "agent_id_hash"),
        "allowlist_root": as_int(data.get("allowlist_root"), "allowlist_root"),
        "state_commitment": as_int(data.get("state_commitment"), "state_commitment"),
        "next_state_commitment": as_int(data.get("next_state_commitment"), "next_state_commitment"),
        "spent_in_window": as_int(data.get("spent_in_window"), "spent_in_window"),
        "tx_amount": as_int(data.get("tx_amount"), "tx_amount"),
        "per_tx_cap": as_int(data.get("per_tx_cap"), "per_tx_cap"),
        "daily_cap": as_int(data.get("daily_cap"), "daily_cap"),
        "nonce": as_int(data.get("nonce"), "nonce"),
        "recipient_hi": as_int(data.get("recipient_hi"), "recipient_hi"),
        "recipient_lo": as_int(data.get("recipient_lo"), "recipient_lo"),
        "recipient_digest": as_int(data.get("recipient_digest"), "recipient_digest"),
    }
    try:
        normalized["allowlist"] = [as_int(v, f"allowlist[{i}]") for i, v in enumerate(data.get("allowlist", []))]
    except TypeError:
        fail("allowlist must be an array")
    allowlist = normalized["allowlist"]

    if normalized["tx_amount"] <= 0:
        fail("GAINZ rule 1 failed: tx_amount must be > 0")
    if normalized["tx_amount"] > normalized["per_tx_cap"]:
        fail("GAINZ rule 1 failed: tx_amount exceeds per_tx_cap")
    if normalized["spent_in_window"] < 0 or normalized["nonce"] < 0:
        fail("GAINZ state is invalid")
    if normalized["spent_in_window"] + normalized["tx_amount"] > normalized["daily_cap"]:
        fail("GAINZ rule 8 failed: daily cap exceeded")
    if len(allowlist) != 4 or normalized["recipient_digest"] not in allowlist:
        fail("GAINZ rule 6 failed: recipient not in allowlist")
    if any(v < 0 for v in [normalized[k] for k in (
        "agent_id_hash", "allowlist_root", "state_commitment", "next_state_commitment",
        "per_tx_cap", "daily_cap", "recipient_hi", "recipient_lo",
    )]):
        fail("negative field input")
    normalized["allowlist_root_hint"] = data.get("allowlist_root")
    return normalized


def build_prover_toml(values: dict) -> str:
    fields = [
        "agent_id_hash", "allowlist_root", "state_commitment", "next_state_commitment",
        "spent_in_window", "tx_amount", "per_tx_cap", "daily_cap", "nonce",
        "recipient_hi", "recipient_lo",
    ]
    lines = [f'{name} = "{values[name]}"' for name in fields]
    leaves = ", ".join(f'"{leaf}"' for leaf in values["allowlist"])
    lines.append(f"allowlist = [{leaves}]")
    return "\n".join(lines) + "\n"


def run_command(cmd: list[str], cwd: Path, timeout: int, env: dict | None = None) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            cmd, cwd=str(cwd), env=env, capture_output=True, text=True, timeout=timeout, check=False
        )
    except subprocess.TimeoutExpired as exc:
        fail(f"command timed out: {' '.join(cmd)} ({exc.timeout}s)")


def encode_public_input(values: dict) -> bytes:
    public = [
        values["agent_id_hash"], values["allowlist_root"],
        values["state_commitment"], values["next_state_commitment"],
    ]
    return b"".join(int(v).to_bytes(32, "big") for v in public)


def post_json(url: str, body: dict, timeout: int = 30) -> tuple[int, dict | str]:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            text = response.read().decode("utf-8")
            try:
                return response.status, json.loads(text)
            except json.JSONDecodeError:
                return response.status, text
    except urllib.error.HTTPError as exc:
        text = exc.read().decode("utf-8", errors="replace")
        try:
            return exc.code, json.loads(text)
        except json.JSONDecodeError:
            return exc.code, text
    except urllib.error.URLError as exc:
        return 0, f"connection failed: {exc.reason}"
    except (TimeoutError, OSError) as exc:
        return 0, f"connection failed: {exc}"


def main() -> None:
    data = load_input()
    values = preflight(data)
    state_hex = f"0x{values['state_commitment']:064x}"
    next_hex = f"0x{values['next_state_commitment']:064x}"

    circuit_json = CIRCUIT_DIR / "target" / f"{CIRCUIT_NAME}.json"
    vk_path = CIRCUIT_DIR / "target" / "vk"
    if not vk_path.exists() and (CIRCUIT_DIR / "target" / "vk.bin").exists():
        vk_path = CIRCUIT_DIR / "target" / "vk.bin"
    if not circuit_json.exists() or not vk_path.exists():
        fail("precompiled circuit or verification key is missing from the template")

    prover_toml = CIRCUIT_DIR / "Prover.toml"
    out_dir = Path(tempfile.mkdtemp(prefix="zk-mesh-proof-"))
    witness = CIRCUIT_DIR / "target" / f"{CIRCUIT_NAME}.gz"
    try:
        prover_toml.write_text(build_prover_toml(values), encoding="utf-8")
        os.chmod(prover_toml, 0o600)

        executed = run_command(["nargo", "execute"], CIRCUIT_DIR, timeout=30)
        if executed.returncode != 0:
            fail(f"nargo execute failed: {executed.stderr.strip()[-1200:]}")

        proved = run_command(
            [
                "bb", "prove",
                "-b", str(circuit_json),
                "-w", str(witness),
                "-k", str(vk_path),
                "-o", str(out_dir / "proof"),
                "--oracle_hash", ORACLE_HASH,
            ],
            CIRCUIT_DIR,
            timeout=25,
        )
        if proved.returncode != 0:
            fail(f"bb prove failed: {proved.stderr.strip()[-1200:]}")

        proof_path = out_dir / "proof"
        public_path = out_dir / "public_inputs"
        if not proof_path.exists():
            fail("bb prove did not write target proof")
        proof_bytes = proof_path.read_bytes()
        public_bytes = public_path.read_bytes() if public_path.exists() else encode_public_input(values)
        if not public_bytes:
            fail("empty public inputs")

        # Hyle's Noir verifier expects public inputs followed by the raw Honk proof.
        reconstructed = public_bytes + proof_bytes
        vk_bytes = vk_path.read_bytes()
        proof_tx = {
            "contract_name": HYLE_CONTRACT,
            "program_id": list(vk_bytes),
            "verifier": "noir",
            "proof": list(reconstructed),
        }
        status, response = post_json(f"{HYLE_NODE_URL}/v1/tx/send/proof", proof_tx)
        if status < 200 or status >= 300:
            fail(f"Hyle proof submission failed ({status or 'network'}): {str(response)[-800:]}")

        tx_hash = ""
        if isinstance(response, dict):
            tx_hash = str(response.get("tx_hash") or response.get("txHash") or response.get("hash") or "")
        explorer = os.environ.get("HYLE_EXPLORER_URL", "http://localhost:4321").rstrip("/")
        print(json.dumps({
            "ok": True,
            "microvm_id": os.environ.get("E2B_SANDBOX_ID", "e2b-sandbox"),
            "state_commitment": state_hex,
            "next_state_commitment": next_hex,
            "spent_in_window": values["spent_in_window"],
            "next_spent_in_window": values["spent_in_window"] + values["tx_amount"],
            "nonce": values["nonce"],
            "next_nonce": values["nonce"] + 1,
            "hyle_tx_hash": tx_hash,
            "hyle_explorer_url": f"{explorer}/explorer/transactions/{tx_hash}" if tx_hash else "",
            "proof_bytes": len(reconstructed),
            "hyle_response": response,
        }))
    finally:
        try:
            prover_toml.unlink(missing_ok=True)
        except OSError:
            pass
        try:
            witness.unlink(missing_ok=True)
        except OSError:
            pass
        shutil.rmtree(out_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
