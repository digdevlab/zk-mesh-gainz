// Syntax-check JavaScript sources without executing them.
import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

const roots = ["client-bare/src", "orchestrator-hermes", "scripts"];
const skipDirs = new Set(["node_modules", ".next", ".tmp"]);
const files = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (skipDirs.has(entry) || entry.startsWith(".tmp-")) continue;
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full);
    else if (/\.(js|mjs|cjs)$/.test(entry)) files.push(full);
  }
}

for (const root of roots) walk(root);

let failed = 0;
for (const file of files.sort()) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    failed += 1;
    console.error(`[check:js] FAIL ${file}\n${result.stderr || result.stdout}`);
  } else {
    console.log(`[check:js] ok ${file}`);
  }
}
if (failed > 0) {
  console.error(`[check:js] ${failed} file(s) failed`);
  process.exit(1);
}
console.log(`[check:js] PASS: ${files.length} file(s)`);
