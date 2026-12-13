#!/usr/bin/env node
// Refreshes engine/exact/scaffold/ from an Exact checkout: what `exact new` writes for an app (its
// launcher, manifest, ignore file and agent notes, with the app's folder name as __NAME__) and Expo
// Build's files, pinned to the checkout's commit. translate.mjs uses it where no checkout is present
// (the hosted runner), so an export can still be made; building it needs a checkout as always.
//
//   node engine/exact/vendor.mjs [<checkout>]   (default $EXACT, then ~/PROJECTS/tools/exact)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expoFiles } from "./translate.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, "scaffold");
const exact = process.argv[2] || process.env.EXACT || path.join(os.homedir(), "PROJECTS/tools/exact");
const NAME = "scaffoldapp";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "choony-scaffold-")), dir = path.join(tmp, NAME);
const run = (args, cwd) => { const r = spawnSync("bun", args, { cwd, encoding: "utf8", env: { ...process.env, EXACT_FEEDBACK: "0" } }); if (r.status !== 0) throw new Error(`bun ${args.join(" ")}: ${(r.stderr || r.stdout).slice(-1500)}`); };
run([path.join(exact, "scripts/exact.mjs"), "new", dir, "--name", "Scaffold App", "--bundle-id", "app.choony.scaffoldapp", "--with", "ios", "--with", "mac", "--with", "android"], tmp);
run(["exact.mjs", "add", "@exact/in-app-browser"], dir);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const keep = ["exact.mjs", ".gitignore", "AGENTS.md", "CLAUDE.md", ".vscode/tasks.json", "app.json", "package.json"];
for (const f of keep) {
  const text = fs.readFileSync(path.join(dir, f), "utf8").replaceAll(NAME, "__NAME__").replaceAll("Scaffold App", "__TITLE__").replaceAll("app.choony.scaffoldapp", "__BUNDLE__");
  fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true });
  fs.writeFileSync(path.join(OUT, f), text);
}
fs.chmodSync(path.join(OUT, "exact.mjs"), 0o755);
const expo = path.join(OUT, "expo");
fs.mkdirSync(expo, { recursive: true });
const missing = expoFiles(expo, exact, { name: "__TITLE__", slug: "__SLUG__", bundleId: "__BUNDLE__" });
const commit = spawnSync("git", ["-C", exact, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
fs.writeFileSync(path.join(OUT, "COMMIT"), commit + "\n");
fs.rmSync(tmp, { recursive: true, force: true });
console.log(JSON.stringify({ scaffold: OUT, commit, files: keep.length, expoMissing: missing }));
