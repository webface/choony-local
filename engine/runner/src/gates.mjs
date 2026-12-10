// The gates. Each returns { name, ok, ms, summary, detail }. Only an exit code or a
// parsed report can pass a gate; nothing the model says counts.
import { spawn } from "node:child_process";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { parseSync } from "oxc-parser";

// Children never see the runner's secrets. On Linux as root they also run as nobody,
// so they cannot read the parent's environment from /proc.
const CLEAN_ENV = { PATH: process.env.PATH, HOME: "/tmp", NODE_ENV: "test", CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" };
const asNobody = process.platform === "linux" && process.getuid?.() === 0 ? { uid: 65534, gid: 65534 } : {};

export function run(cwd, cmd, args, { timeoutMs = 300_000, env = CLEAN_ENV, user = asNobody } = {}) {
  return new Promise((resolve) => {
    const t = Date.now();
    const child = spawn(cmd, args, { cwd, env, ...user, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, ms: Date.now() - t }); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out: String(e), ms: Date.now() - t }); });
  });
}

const tail = (s, n = 3500) => (s.length > n ? "…" + s.slice(-n) : s);
const bin = (dir, name) => join(dir, "node_modules/.bin", name);

// ---- Pure: the model and its stories may only use the domain library and effect.
const ALLOWED_SRC = [/^@alchemy\.run\/domain(\/[A-Za-z]+)?$/, /^effect(\/[A-Za-z]+)?$/, /^\.\/[\w.-]+\.ts$/];
const ALLOWED_TEST = [...ALLOWED_SRC, /^@effect\/vitest$/, /^\.\.\/src\/[\w.-]+\.ts$/];
const FORBIDDEN = new Set(["process", "globalThis", "global", "require", "eval", "Function", "fetch", "WebAssembly",
  "Deno", "Bun", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "Worker", "SharedArrayBuffer", "Atomics", "module", "__dirname", "__filename"]);

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const n of node) walk(n, visit); return; }
  if (typeof node.type === "string") visit(node);
  for (const k in node) if (k !== "parent") { const v = node[k]; if (v && typeof v === "object") walk(v, visit); }
}

export function agentFiles(dir) {
  const list = [];
  for (const sub of ["src", "test"]) {
    const d = join(dir, sub);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) if (f.endsWith(".ts") && f !== "verify.test.ts") list.push(`${sub}/${f}`);
  }
  if (existsSync(join(dir, "ui/app.json"))) list.push("ui/app.json");
  return list;
}

export function pure(dir) {
  const t = Date.now(), problems = [];
  for (const rel of agentFiles(dir).filter((f) => f.endsWith(".ts"))) {
    const code = readFileSync(join(dir, rel), "utf8");
    const allowed = rel.startsWith("test/") ? ALLOWED_TEST : ALLOWED_SRC;
    const { program, errors } = parseSync(rel, code, { sourceType: "module", lang: "ts" });
    if (errors?.length) { problems.push(`${rel}: does not parse (${errors[0].message})`); continue; }
    walk(program, (n) => {
      const src = n.type === "ImportDeclaration" || n.type === "ExportNamedDeclaration" || n.type === "ExportAllDeclaration" ? n.source?.value : null;
      if (src && !allowed.some((re) => re.test(src))) problems.push(`${rel}: imports "${src}", which a model may not use`);
      if (n.type === "ImportExpression") problems.push(`${rel}: dynamic import() is not allowed`);
      if (n.type === "Identifier" && FORBIDDEN.has(n.name)) problems.push(`${rel}: uses "${n.name}", which a model may not touch`);
      if (n.type === "MetaProperty") problems.push(`${rel}: import.meta is not allowed`);
      // The prover misreads a key built from text in keyOf (`${a}|${b}`, a + ":" + b): it then
      // disagrees with the running code and proves nothing for that decision. Two keys that
      // join to the same text are also an attack ("D|"+"E" is "D"+"|E"). Use an exported helper.
      if (rel.startsWith("src/") && (n.type === "Property" || n.type === "ObjectProperty") && (n.key?.name ?? n.key?.value) === "keyOf" && n.value) {
        let joined = false;
        walk(n.value, (m) => { if (m.type === "TemplateLiteral" && m.expressions?.length) joined = true; if (m.type === "BinaryExpression" && m.operator === "+") joined = true; });
        if (joined) problems.push(`${rel}: a keyOf joins text into a key. The prover cannot read it, and two different pairs can join to the same key ("D|" with "E", "D" with "|E"). Write an exported helper in the same file, export function pairKey(a: string, b: string): string { return JSON.stringify([a, b]); }, call it in keyOf, and store both parts in the record so the decision can check them.`);
      }
    });
  }
  const uniq = [...new Set(problems)];
  return { name: "pure", ok: uniq.length === 0, ms: Date.now() - t, summary: uniq.length ? `${uniq.length} problem(s)` : "only the domain library and effect", detail: uniq.join("\n") };
}

// ---- Types
export async function types(dir) {
  const r = await run(dir, bin(dir, "tsc"), ["--noEmit", "--pretty", "false"]);
  const errs = r.out.split("\n").filter((l) => /error TS\d+/.test(l));
  const fixed = errs.filter((l) => /^(server\/|test\/verify\.test\.ts|alchemy\.run\.ts)/.test(l));
  const note = fixed.length ? `\n\n${fixed.length} error(s) are in Proofbox's fixed files, which you cannot edit. They mean your model's shape does not fit them: App must be a Domain.Model whose layer builds with Layer.empty (no policies, sagas, projections or external systems), exported from src/App.model.ts.` : "";
  // The first errors are the cause; later ones are usually fallout. Show the model's own files
  // first, a dozen at most, each cut to a readable length.
  const own = errs.filter((l) => !fixed.includes(l));
  const shown = [...own, ...fixed].slice(0, 12).map((l) => (l.length > 420 ? l.slice(0, 420) + " …" : l));
  const more = errs.length > shown.length ? `\n(${errs.length - shown.length} more; fix these first, the rest often go with them)` : "";
  return { name: "types", ok: r.code === 0, ms: r.ms, summary: r.code === 0 ? "no type errors" : `${errs.length} type error(s)`, detail: (shown.join("\n") || tail(r.out)) + more + note };
}

// ---- Stories, and coverage: every settled decision [dN] needs a passing story named for it.
export async function stories(dir, decisionIds = []) {
  const files = agentFiles(dir).filter((f) => f.startsWith("test/") && f.endsWith(".ts"));
  if (!files.length) return { name: "stories", ok: false, ms: 0, summary: "no stories written yet", detail: "", tests: [] };
  const report = join(dir, ".proofbox/stories.json");
  const r = await run(dir, bin(dir, "vitest"), ["run", ...files, "--reporter=json", `--outputFile=${report}`, "--pool=threads"]);
  let tests = [];
  try {
    const j = JSON.parse(readFileSync(report, "utf8"));
    tests = j.testResults.flatMap((f) => f.assertionResults.map((a) => ({
      file: relative(dir, f.name), name: a.title, ok: a.status === "passed",
      error: a.failureMessages?.join("\n").split("\n").slice(0, 12).join("\n") ?? "",
    })));
  } catch {}
  const failed = tests.filter((x) => !x.ok);
  const covered = new Set(tests.filter((x) => x.ok).flatMap((x) => [...x.name.matchAll(/\[([dc]\d+)\]/g)].map((m) => m[1])));
  const missing = decisionIds.filter((id) => !covered.has(id));
  // A story has to do something and check something: a title with the right id is not enough.
  const hollow = [];
  for (const f of files) {
    let text = ""; try { text = readFileSync(join(dir, f), "utf8"); } catch {}
    const marks = [...text.matchAll(/\bit(?:\.effect)?\(\s*["'`]([^"'`\n]*\[[dc]\d+\][^"'`\n]*)["'`]/g)];
    marks.forEach((m, i) => {
      const body = text.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : text.length);
      if (!/Story\.when\(/.test(body) || !/Story\.(then|rejected)\(/.test(body)) hollow.push(m[1]);
    });
  }
  const ok = r.code === 0 && tests.length > 0 && failed.length === 0 && missing.length === 0 && hollow.length === 0;
  const parts = [`${tests.length - failed.length}/${tests.length} pass`];
  if (missing.length) parts.push(`no passing story for ${missing.join(", ")}`);
  if (hollow.length) parts.push(`${hollow.length} stor${hollow.length > 1 ? "ies check" : "y checks"} nothing`);
  const detail = hollow.length && !failed.length ? `These stories send no request or check no outcome. Each needs a Story.when(...) and a Story.then(...) or Story.rejected(...):\n${hollow.map((h) => `  ${h}`).join("\n")}` : failed.length ? failed.map((f) => `✗ ${f.name}\n${f.error}`).join("\n\n") : tests.length ? (missing.length ? `Every answer needs a story whose name starts with its id, e.g. it.effect("[${missing[0]}] ...")` : "") : tail(r.out);
  return { name: "stories", ok, ms: r.ms, summary: parts.join(", "), detail: tail(detail), tests, missing };
}

// ---- Proof: the model builds, and Verify finds no broken rule.
export async function proof(dir, { deep = false } = {}) {
  // deep: one request further (4 instead of 3), with a far larger budget and 12 minutes.
  const LIMIT = deep ? 720_000 : 360_000;
  // CI is off for this run only: under CI the library refuses any rule its lock file does not
  // already have, and a first build has no lock yet.
  const base = { ...CLEAN_ENV, CI: "false" };
  const env = deep ? { ...base, PROOF_DEPTH: "4", PROOF_BUDGET: "1500000", PROOF_TIMEOUT_MS: String(LIMIT - 5000) } : base;
  const r = await run(dir, bin(dir, "vitest"), ["run", "test/verify.test.ts", "--pool=forks"], { timeoutMs: LIMIT, env });
  if (r.code === null || (r.ms >= LIMIT - 6000 && r.code !== 0)) {
    return { name: "proof", ok: false, ms: r.ms, timedOut: true, summary: deep ? "the deeper check did not finish in 12 minutes" : "the proof did not finish in 6 minutes", detail: "The model has too many states to check. The usual cause is one aggregate holding too much (a whole studio with every class inside it): split it so each aggregate is one thing with its own rules (one class, one room, one item). Then keep state small: bounded lists, narrow inputs (Schema checks on numbers and string lengths), and move anything that is only displayed into a view.", report: null };
  }
  let report = null;
  try { report = JSON.parse(readFileSync(join(dir, ".proofbox/verify.json"), "utf8")); } catch {}
  const rules = report?.rules ?? [];
  const broken = rules.filter((x) => x.standing === "broken" || x.standing === "unseen" || x.standing === "unreached");
  const proved = rules.filter((x) => x.standing === "proved").length, checked = rules.filter((x) => x.standing === "checked" || x.standing === "reached").length;
  // The prover says when it could not finish (it stopped at its budget, gave up on a rule, or
  // could not read some code). A check that did not finish is not a pass.
  const undone = report?.undone ?? [];
  const ok = r.code === 0 && report && broken.length === 0 && rules.length > 0 && undone.length === 0;
  const holds = proved + checked, depth = report?.explored?.depth ?? 2;
  const summary = !report ? "the model did not build" : rules.length === 0 ? "no rules to prove: add invariants"
    : broken.length ? `${broken.length} rule${broken.length > 1 ? "s" : ""} broken, ${holds} hold`
    : undone.length ? "the check could not finish"
    : report.failures?.length ? `${report.failures.length} sequence${report.failures.length > 1 ? "s" : ""} the checker found did not behave the same on the running model`
    : r.code !== 0 ? "the proof run failed before it finished"
    : `${holds} rules hold: ${proved} proved for every case, ${checked} checked in every sequence of up to ${depth} requests`;
  const unread = undone.some((u) => /could not read/.test(u));
  const why = undone.length && !broken.length ? `The check did not finish, so nothing is proved yet:\n${undone.map((u) => `  - ${u}`).join("\n")}\n${unread ? "Rewrite the lines it could not read so decide, evolve and the invariants use only plain comparisons, arithmetic, object spreads and array methods (some, every, filter, map, includes, length, find): no string methods (toLowerCase, trim, normalize, split), no regular expressions, no Date, no Math.random, no helper functions defined elsewhere, no loops with mutation. Compare text exactly as given.\n" : "Make the model smaller to check: bounded lists, narrow inputs (Schema checks on numbers and string lengths), fewer commands and fewer fields per aggregate.\n"}\n` : "";
  return { name: "proof", ok: !!ok, ms: r.ms, summary, detail: tail(why + (report ? report.text : r.out)), report };
}
