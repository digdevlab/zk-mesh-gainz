#!/usr/bin/env bash
# Zero-.env policy audit. Fails on local/tracked secret files or obvious raw keys.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

fail=0
note() { printf '[audit] %s\n' "$*"; }
bad() { printf '[audit][FAIL] %s\n' "$*" >&2; fail=1; }

note "Checking for forbidden secret files"
while IFS= read -r -d '' file; do
  case "$file" in
    *.env.example) continue ;;
  esac
  bad "forbidden secret file on disk: $file"
done < <(find . -type f \( -name '.env' -o -name '.env.*' -o -name 'Prover.toml' \) \
  -not -path './node_modules/*' -not -path './web/node_modules/*' \
  -not -path './.next/*' -not -path './web/.next/*' \
  -not -path './.tmp-*/*' -not -path './contracts-zk/out/*' -not -path './contracts-zk/cache/*' \
  -print0)

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  note "Checking tracked files"
  if git ls-files | grep -E '(^|/)\.env($|\.)|(^|/)Prover\.toml$' | grep -v '\.env\.example$' | grep -q .; then
    git ls-files | grep -E '(^|/)\.env($|\.)|(^|/)Prover\.toml$' | grep -v '\.env\.example$' | while read -r tracked; do
      printf '[audit][FAIL] forbidden tracked file: %s\n' "$tracked" >&2
    done
    fail=1
  fi
fi

note "Checking .gitignore blocks .env* and Prover.toml"
grep -q '^\.env$' .gitignore || bad ".gitignore must ignore .env"
grep -q '^\*\*/\.env$' .gitignore || bad ".gitignore must ignore nested .env files"
grep -q '^Prover\.toml$' .gitignore || bad ".gitignore must ignore Prover.toml"
grep -q '^\*\*/Prover\.toml$' .gitignore || bad ".gitignore must ignore nested Prover.toml"

note "Scanning source for obvious raw E2B or Cerebras API keys"
if grep -R -n -E --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.tmp-* --exclude-dir=.git \
  --exclude='package-lock.json' --exclude='*.map' --exclude='audit-zero-env.sh' \
  '(e2b_[A-Za-z0-9]{20,}|csk-[A-Za-z0-9]{20,})' . >/tmp/zk-mesh-key-scan.txt 2>/dev/null; then
  cat /tmp/zk-mesh-key-scan.txt >&2
  bad "possible hardcoded API key found"
fi
rm -f /tmp/zk-mesh-key-scan.txt

if [ "$fail" -ne 0 ]; then
  echo "[audit] FAILED" >&2
  exit 1
fi
echo "[audit] PASS: zero-.env policy holds"
