// A job folder: the template's fixed files, its installed packages (linked), and the agent's files.
import { mkdirSync, cpSync, symlinkSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, chownSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { agentFiles } from "./gates.mjs";

export const TEMPLATE = resolve(process.env.PROOFBOX_TEMPLATE ?? new URL("../../template", import.meta.url).pathname);
const JOBS = process.env.PROOFBOX_JOBS ?? "/tmp/proofbox-jobs";
const FIXED = ["package.json", "tsconfig.json", "server", "alchemy.run.ts", "test/verify.test.ts"];
export const SAFE_PATH = /^((src|test)\/[A-Za-z][\w.-]*\.ts|ui\/app\.json)$/;

export function makeJob(files = {}) {
  const id = randomUUID().slice(0, 8);
  const dir = join(JOBS, id);
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "test"), { recursive: true });
  mkdirSync(join(dir, ".proofbox"), { recursive: true });
  for (const f of FIXED) if (existsSync(join(TEMPLATE, f))) cpSync(join(TEMPLATE, f), join(dir, f), { recursive: true });
  symlinkSync(join(TEMPLATE, "node_modules"), join(dir, "node_modules"));
  // server/assets.ts is generated (page, rules, fonts) and not in git: a fresh clone has none.
  if (!existsSync(join(dir, "server/assets.ts"))) execFileSync(process.execPath, [join(dir, "server/pack.mjs")], { stdio: "ignore" });
  for (const [p, c] of Object.entries(files)) writeAgentFile(dir, p, c);
  handOver(dir);
  return { id, dir };
}

// On Linux as root, gate children run as nobody: give them the job folder (not the linked packages).
export function handOver(dir) {
  if (process.platform !== "linux" || process.getuid?.() !== 0) return;
  const walk = (d) => { chownSync(d, 65534, 65534); for (const f of readdirSync(d, { withFileTypes: true })) { if (f.name === "node_modules") continue; const p = join(d, f.name); if (f.isDirectory()) walk(p); else chownSync(p, 65534, 65534); } };
  walk(dir);
}

export function writeAgentFile(dir, path, content) {
  if (!SAFE_PATH.test(path) || path === "test/verify.test.ts") throw new Error(`refused: ${path} (only src/*.ts, test/*.ts and ui/app.json)`);
  if (content.length > 200_000) throw new Error(`refused: ${path} is too large`);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

export function readAgentFiles(dir) {
  return Object.fromEntries(agentFiles(dir).map((p) => [p, readFileSync(join(dir, p), "utf8")]));
}

export function removeJob(dir) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }

// Example files the builder learns the conventions from (the template's own model and a story).
export function exampleFiles() {
  const out = {};
  for (const p of ["src/App.model.ts", "test/Example.story.test.ts", "ui/app.json"]) if (existsSync(join(TEMPLATE, p))) out[p] = readFileSync(join(TEMPLATE, p), "utf8");
  return out;
}

// A second, fuller example: a paid booking app with an owner side, photos, a rule across one
// person's bookings (a Decision), a list of the person's own things and a by-day timetable. It is
// a build that passed every gate, kept as it was written.
export function exampleFiles2() {
  const root = new URL("./examples/booking/", import.meta.url).pathname, out = {};
  const walk = (d) => { if (!existsSync(d)) return; for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else out[p.slice(root.length)] = readFileSync(p, "utf8"); } };
  walk(root);
  return out;
}

export function referenceDocs() {
  const base = join(TEMPLATE, "node_modules/@alchemy.run/domain/skills/alchemy-domain");
  const read = (f) => (existsSync(join(base, f)) ? readFileSync(join(base, f), "utf8") : "");
  return [read("SKILL.md"), read("references/modeling.md"), read("references/building-blocks.md"), read("references/testing.md")].join("\n\n---\n\n");
}
