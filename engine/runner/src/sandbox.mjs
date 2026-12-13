// Runs INSIDE a throwaway container. Reads one job as JSON on stdin, prints one result line on stdout.
// { op: "gates", files, ids, gates: [...] }            -> { results: [...] }
// { op: "deploy", files, rules, stage, state, broker } -> { results, url, state }   (no real token here)
// { op: "destroy", stage, state, broker }             -> { destroyed }
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from "node:fs";
import { homeIcon } from "./homeicon.mjs";
import { join, relative, dirname } from "node:path";
import { makeJob } from "./workspace.mjs";
import * as G from "./gates.mjs";
import { ui as uiGate } from "./uigate.mjs";

const job = JSON.parse(readFileSync(0, "utf8"));
const out = (o) => process.stdout.write("\n@@PROOFBOX@@" + JSON.stringify(o) + "\n");
const slim = (r) => ({ name: r.name, ok: r.ok, ms: r.ms, summary: r.summary, detail: r.detail, tests: r.tests, missing: r.missing, report: r.report });

async function gates(dir, ids, names, { lock, deep } = {}) {
  const results = [];
  // The rules as last agreed, for the proof to hold the new ones against.
  if (typeof lock === "string" && lock.length < 400_000) { try { JSON.parse(lock); writeFileSync(join(dir, ".proofbox/rules.lock.json"), lock); } catch {} }
  for (const n of names) {
    const r = n === "pure" ? G.pure(dir) : n === "types" ? await G.types(dir) : n === "stories" ? await G.stories(dir, ids) : n === "ui" ? await uiGate(dir) : await G.proof(dir, { deep: !!deep });
    results.push({ ...slim(r), spec: r.spec });
  }
  return results;
}
function saveState(dir) {
  const root = join(dir, ".alchemy"), o = {};
  if (!existsSync(root)) return o;
  // Only what Alchemy needs to find its resources again: state, not build bundles or logs.
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); const rel = relative(root, p); if (/^(bundles|log|cache)(\/|$)/.test(rel)) continue; if (statSync(p).isDirectory()) walk(p); else o[rel] = readFileSync(p).toString("base64"); } };
  walk(root); return o;
}
function restoreState(dir, state) {
  for (const [rel, b64] of Object.entries(state ?? {})) { if (rel.includes("..")) continue; const p = join(dir, ".alchemy", rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, Buffer.from(String(b64), "base64")); }
}
const alchemyEnv = (b) => b.url === "intercept" ? ({
  PATH: process.env.PATH, HOME: "/tmp", CI: "1", NO_COLOR: "1",
  CLOUDFLARE_API_TOKEN: "placeholder-the-worker-holds-the-real-one", CLOUDFLARE_ACCOUNT_ID: b.account,
  NODE_EXTRA_CA_CERTS: "/etc/cloudflare/certs/cloudflare-containers-ca.crt",
}) : ({
  PATH: process.env.PATH, HOME: "/tmp", CI: "1", NO_COLOR: "1",
  CLOUDFLARE_API_TOKEN: "placeholder-the-broker-holds-the-real-one", CLOUDFLARE_ACCOUNT_ID: b.account,
  PROOFBOX_BROKER: b.url, PROOFBOX_BROKER_KEY: b.key, NODE_OPTIONS: `--import ${new URL("./fetch-shim.mjs", import.meta.url).pathname}`,
});

try {
  if (job.op === "gates") {
    const { dir } = makeJob(job.files ?? {});
    out({ results: await gates(dir, job.ids ?? [], job.gates ?? ["pure", "types", "stories", "proof"], { lock: job.lock, deep: job.deep }) });
  } else if (job.op === "deploy") {
    const { dir } = makeJob(job.files ?? {});
    const names = existsSync(join(dir, "ui/app.json")) ? ["pure", "types", "stories", "ui", "proof"] : ["pure", "types", "stories", "proof"];
    const results = await gates(dir, job.ids ?? [], names);
    if (!results.every((r) => r.ok)) { out({ results: results.map(({ spec, ...r }) => r), shipped: false }); process.exit(0); }
    const proof = results.find((x) => x.name === "proof")?.report?.rules ?? [];
    const ui = results.find((x) => x.name === "ui")?.spec ?? null;
    const assets = Object.fromEntries(Object.entries(job.assets ?? {}).filter(([k, v]) => /^(logo|hero)$/.test(k) && /^data:image\/(svg\+xml|jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(v)) && String(v).length < 3_000_000));
    // The home-screen icon (a 512 px PNG) is made here from the logo, never taken from the request.
    const icon = await homeIcon(assets.logo, ui?.brand?.accent);
    if (icon) assets.icon = icon;
    writeFileSync(join(dir, "server/rules.json"), JSON.stringify({ ...(job.rules ?? {}), ui, assets, proof: proof.map((x) => ({ name: x.name, kind: x.kind, standing: x.standing, seen: x.seen, depth: x.depth })) }));
    const pack = await G.run(dir, process.execPath, ["server/pack.mjs"], { user: {} });
    if (pack.code !== 0) throw new Error("could not pack the page");
    const t = await G.types(dir);
    if (!t.ok) throw new Error("the packed app does not type-check: " + t.detail.slice(0, 400));
    restoreState(dir, job.state);
    const r = await G.run(dir, join(dir, "node_modules/.bin/alchemy"), ["deploy", "--stage", job.stage, "--yes", "--no-input"], { env: alchemyEnv(job.broker), user: {}, timeoutMs: 720_000 }); // a list rebuilt from history (a view whose version went up) can take minutes
    const url = (r.out.match(/url:\s*'([^']+)'/) ?? [])[1];
    const log = r.out.split("\n").filter((l) => /INFO: \[|Done|ERROR|refused/.test(l)).slice(-30).map((l) => l.replace(/^\[[\d:.]+\] /, "").slice(0, 300));
    out({ results: results.map(({ spec, ...x }) => x), shipped: r.code === 0 && !!url, url, log, state: saveState(dir), error: r.code === 0 ? undefined : log.filter((l) => /ERROR|refused/.test(l)).slice(-4).join(" | ") });
  } else if (job.op === "destroy") {
    // Alchemy loads the stack to tear it down, so the app's files and packed page must be there.
    const { dir } = makeJob(job.files ?? {});
    writeFileSync(join(dir, "server/rules.json"), JSON.stringify(job.rules ?? {}));
    await G.run(dir, process.execPath, ["server/pack.mjs"], { user: {} });
    restoreState(dir, job.state);
    const r = await G.run(dir, join(dir, "node_modules/.bin/alchemy"), ["destroy", "--stage", job.stage, "--yes", "--no-input"], { env: alchemyEnv(job.broker), user: {}, timeoutMs: 300_000 });
    out({ destroyed: r.code === 0, log: r.out.split("\n").filter((l) => /Done|ERROR/.test(l)).slice(-5) });
  } else out({ error: "unknown op" });
} catch (e) { out({ error: String(e.message ?? e) }); }
