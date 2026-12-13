#!/usr/bin/env node
// Checks an exported Exact project (engine/exact/translate.mjs's output) with Exact's own tools.
// Runs on the host, not in the gates sandbox: Exact's toolchain (Rust, Bun, Chromium) is too large.
// A failure stops the native export only; the web app is unaffected.
//
//   node engine/exact/check.mjs <exported dir> [--tests] [--verify]
//
// Always: `contract build --json --errors-only` (every compile error, and app.ts type-checked).
// --tests: `test web app.test.contract`, the generated smoke tests (the app's server must answer at its
// API address). They only sign in and read, so they never write into the owner's data.
// --verify: `verify web` (light and dark, two widths, the largest text, the accessibility tree).
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function step(dir, args, timeoutMs) {
  const t0 = Date.now();
  const r = spawnSync("bun", ["exact.mjs", ...args], { cwd: dir, encoding: "utf8", timeout: timeoutMs, env: { ...process.env, EXACT_FEEDBACK: "0" } });
  return { code: r.status, out: `${r.stdout || ""}${r.stderr || ""}`, ms: Date.now() - t0, timedOut: r.error?.code === "ETIMEDOUT" };
}

export function check(dir, { tests = false, verify = false } = {}) {
  dir = path.resolve(dir);
  const report = { dir, ok: true, compile: null, tests: null, verify: null };
  const c = step(dir, ["contract", "build", "app.contract", "--json", "--errors-only"], 10 * 60_000);
  let errors = null; try { errors = JSON.parse(c.out.slice(c.out.indexOf("["), c.out.lastIndexOf("]") + 1)); } catch {}
  report.compile = { ok: c.code === 0 && Array.isArray(errors) && errors.length === 0, errors: errors ?? [{ message: c.out.slice(-1500) }], ms: c.ms };
  if (!report.compile.ok) { report.ok = false; return report; }
  if (tests) {
    const t = step(dir, ["test", "web", "app.test.contract"], 30 * 60_000);
    const lines = t.out.split("\n").filter((l) => /^test "|^  /.test(l));
    const passed = lines.filter((l) => /: ok$/.test(l)).length, failed = lines.filter((l) => /: FAIL$/.test(l)).length;
    report.tests = { ok: t.code === 0 && failed === 0 && passed > 0, passed, failed, lines, ms: t.ms, timedOut: t.timedOut };
    if (!report.tests.ok) report.ok = false;
  }
  if (verify) {
    const v = step(dir, ["verify", "web"], 30 * 60_000);
    report.verify = { ok: v.code === 0, tail: v.out.split("\n").slice(-30), ms: v.ms, timedOut: v.timedOut };
    if (!report.verify.ok) report.ok = false;
  }
  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const dir = process.argv[2];
  if (!dir) { console.error("usage: check.mjs <exported dir> [--tests] [--verify]"); process.exit(2); }
  const r = check(dir, { tests: process.argv.includes("--tests"), verify: process.argv.includes("--verify") });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
