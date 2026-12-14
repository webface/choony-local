// Choony studio: interview -> a model builds an Alchemy app -> sealed gates -> live preview -> deploy.
// It talks only to the services you set in Settings (the model, and optionally fal, Cloudflare,
// Resend, Stripe), and only for what you ask it to do. See KEYS.md for every key and where it goes.
// node studio/server.mjs   (then open http://127.0.0.1:7788)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID, createHmac } from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DATA = process.env.CHOONY_DATA ?? path.join(ROOT, "data");
const PORT = Number(process.env.CHOONY_PORT ?? 7788);
const IMAGE = process.env.CHOONY_IMAGE ?? "choony-local-engine:dev";
const S = await import(path.join(ROOT, "studio/settings.mjs"));
const checks = await import(path.join(ROOT, "studio/checks.mjs"));
const DOM = await import(path.join(ROOT, "studio/domains.mjs"));
// The model and engine come from Settings (or the environment) and change without a restart.
let MODEL = "", LLM = "", ENGINE = "", ENGINE_NAME = "";
function applyModel() {
  const ep = S.endpoints();
  MODEL = ep.build.model || "(server default)"; LLM = ep.build.url + "/chat/completions";
  // A llama.cpp server reports /health and /slots (live progress). CHOONY_ENGINE points at it when a gateway sits in front.
  ENGINE = (process.env.CHOONY_ENGINE ?? (ep.build.flavor === "llamacpp" ? ep.build.url : "")).replace(/\/v1(\/.*)?$/, "").replace(/\/$/, "");
  ENGINE_NAME = process.env.CHOONY_ENGINE_NAME ?? (S.PRESETS.find((x) => x.id === ep.build.preset)?.name ?? "custom") + " · " + MODEL;
  return ep;
}
fs.mkdirSync(path.join(DATA, "projects"), { recursive: true });
fs.mkdirSync(path.join(DATA, "jobs"), { recursive: true });
fs.mkdirSync(path.join(DATA, "apps"), { recursive: true });
// The engine reads these when it is first imported (the model itself is set through useEndpoints).
Object.assign(process.env, { PROOFBOX_JOBS: path.join(DATA, "jobs"), PROOFBOX_TEMPLATE: path.join(ROOT, "engine/template"), PROOFBOX_SANDBOX_IMAGE: IMAGE });
const E = (f) => import(path.join(ROOT, "engine/runner/src", f));
const { grillStep, questionFromBreak } = await E("grill.mjs");
const { build } = await E("build.mjs");
const { makeJob } = await E("workspace.mjs");
const { usage, useEndpoints } = await E("model.mjs");
const { makeImagery, makeImage, imageryAvailable, useFalKey } = await E("imagery.mjs");
const { chat } = await E("model.mjs");
const D = await import(path.join(ROOT, "studio/deploy.mjs"));
function applySettings() { const s = S.load(); useEndpoints(applyModel()); useFalKey(s.images.provider === "fal" ? s.images.falKey : ""); return s; }
applySettings();
const ownerEmail = () => S.load().owner.email || "owner@local.test";

// ---------- projects ----------
const file = (id) => path.join(DATA, "projects", id + ".json");
const load = (id) => { if (!/^[a-z0-9]{8}$/.test(id) || !fs.existsSync(file(id))) return null; const p = JSON.parse(fs.readFileSync(file(id), "utf8")); if (p.status === "building" && !busy.has(p.id)) p.status = "stopped"; return p; };
const save = (p) => { p.updated = Date.now(); fs.writeFileSync(file(p.id), JSON.stringify(p, null, 1)); return p; };
const list = () => fs.readdirSync(path.join(DATA, "projects")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "projects", f), "utf8"))).sort((a, b) => b.created - a.created);
const summary = (p) => ({ id: p.id, brief: p.brief, title: p.ui?.brand?.name ?? null, status: p.status, created: p.created, decisions: p.decisions.length, preview: p.preview?.url ?? null, stats: p.stats ?? null });

// ---------- live events (SSE) ----------
const streams = new Map(); // id -> Set(res)
const busy = new Set();
const ctl = new Map(); // id -> AbortController for a running build
function emit(p, ev) {
  ev.t = Date.now();
  // Saved with every event, so a reload replays exactly what happened (it used to lag until the next status change).
  if (!["file"].includes(ev.type)) { p.events = [...(p.events ?? []).slice(-400), ev]; save(p); }
  for (const r of streams.get(p.id) ?? []) r.write(`data: ${JSON.stringify(ev)}\n\n`);
}
const status = (p, s, extra = {}) => { p.status = s; Object.assign(p, extra); save(p); emit(p, { type: "status", status: s, pending: p.pending ?? null }); };

// ---------- interview ----------
async function ask(p, lastAnswer) {
  emit(p, { type: "thinking", what: lastAnswer ? "writing the rule and the next question" : "reading the brief" });
  const t0 = Date.now();
  const s = await grillStep({ brief: p.brief, decisions: p.decisions.filter((d) => d.id !== lastAnswer?.id), lastAnswer });
  p.stats = { ...(p.stats ?? {}), grillMs: (p.stats?.grillMs ?? 0) + Date.now() - t0, questions: p.decisions.length + (s.next ? 1 : 0) };
  if (s.rule && lastAnswer) Object.assign(lastAnswer, { story: s.rule.story, always: s.rule.always, refusal: s.rule.refusal, kind: s.rule.kind === "setup" ? "setup" : "rule" });
  if (lastAnswer) emit(p, { type: "rule", id: lastAnswer.id, story: lastAnswer.story, always: lastAnswer.always, kind: lastAnswer.kind });
  p.pending = s.done || !s.next || p.decisions.length >= 10 ? null : { ...s.next, n: p.decisions.length + 1 };
  status(p, p.pending ? "interview" : "ready");
}
async function answer(p, text) {
  const q = p.pending; if (!q) throw new Error("no open question");
  const d = { id: `d${p.decisions.length + 1}`, branch: q.branch, question: q.question, answer: String(text).slice(0, 600), fromProof: q.fromProof ? true : undefined };
  p.decisions.push(d); p.pending = null; save(p);
  emit(p, { type: "answer", id: d.id, question: d.question, answer: d.answer });
  if (!q.fromProof) return ask(p, d);
  // Answer to a checker question: settle its rule, then rebuild keeping every earlier rule locked.
  await ask(p, d); p.pending = null; save(p);
  return runBuild(p, `The person settled ${d.id} after the prover found a sequence that broke a rule. Change the model and stories so ${d.id} holds and every earlier rule still holds.`);
}
const pick = (q) => `${q.options[0].label}: ${q.options[0].detail ?? ""}`;
async function autoAnswer(p) {
  // An interview cut off mid-way (no open question yet) picks up where it stopped.
  const last = p.decisions.at(-1);
  if (!p.pending && (p.status === "interview" || (last && !last.story && !last.always))) await ask(p, last);
  while (p.pending) await answer(p, pick(p.pending));
}

// ---------- build ----------
async function runBuild(p, followUp, opts = {}) {
  if (!p.decisions.length) throw new Error("answer at least one question first");
  status(p, "building");
  const { dir } = makeJob(followUp ? p.files ?? {} : {});
  const t0 = Date.now(), u0 = { ...usage };
  emit(p, { type: "build-start", dir: path.basename(dir), followUp: !!followUp });
  const ac = new AbortController(); ctl.set(p.id, ac);
  // A reprove that throws (a cancel, a dropped model call) also leaves the working app as it was.
  const res = await build({ dir, brief: p.brief, decisions: p.decisions, followUp, lock: followUp && !opts.noLock ? p.lock : undefined, imagery: opts.imagery ?? true, maxTurns: opts.maxTurns, signal: ac.signal,
    emit: (e) => emit(p, e.type === "file" ? { type: "file", path: e.path, content: String(e.content ?? "").slice(0, 20000) } : e) })
    .catch((e) => { if (opts.keepOnFail) return { status: "cancelled", turns: 0, error: String(e?.message ?? e) }; throw e; });
  const ms = Date.now() - t0;
  const stats = { ...(p.stats ?? {}), builds: (p.stats?.builds ?? 0) + 1, turns: (p.stats?.turns ?? 0) + res.turns, buildMs: (p.stats?.buildMs ?? 0) + ms,
    tokensOut: (p.stats?.tokensOut ?? 0) + usage.completion - u0.completion, tokensIn: (p.stats?.tokensIn ?? 0) + usage.prompt - u0.prompt,
    // What each build cost (hosted providers that report it; a local model is 0) and which model wrote it.
    cost: Number(p.stats?.cost ?? 0) + Number(res.cost ?? 0), models: [...new Set([...(p.stats?.models ?? []), MODEL])] };
  // A reprove that did not come back green leaves the working app exactly as it was.
  if (opts.keepOnFail && res.status !== "green") {
    p.stats = stats; emit(p, { type: "build-end", status: res.status, turns: res.turns, ms });
    opts.onFail?.();
    emit(p, { type: "error", msg: opts.failMsg ? opts.failMsg(res) : "the reshape did not come back green; the app is unchanged" }); status(p, "green"); return;
  }
  // The version being replaced is kept (last 5), so "Go back" always works.
  if (opts.keepOnFail && p.files) p.versions = [...(p.versions ?? []), { at: Date.now(), label: opts.label ?? "before a change", files: p.files, ui: p.ui, report: p.report, decisions: opts.decisionsBefore ?? p.decisions.length }].slice(-5);
  if (opts.onGreen && res.status === "green") opts.onGreen();
  Object.assign(p, { dir, files: res.files, report: res.report ?? p.report, ui: res.ui ?? p.ui, assets: Object.keys(res.assets ?? {}).length ? res.assets : p.assets, stats });
  emit(p, { type: "build-end", status: res.status, turns: res.turns, ms });
  if (res.status === "green") { status(p, "green"); return startPreview(p).catch((e) => emit(p, { type: "error", msg: "preview: " + e.message })); }
  if (res.status === "question") {
    p.lock = res.lock;
    emit(p, { type: "thinking", what: "turning the broken rule into a question" });
    const q = await questionFromBreak({ brief: p.brief, decisions: p.decisions, rule: res.rule, story: res.story });
    p.pending = { ...q, n: p.decisions.length + 1 };
    return status(p, "interview");
  }
  status(p, "stopped");
}

// A change the owner asks for, on an app that already works. Old data is replayed into the new
// version, so existing actions and their fields must keep working.
const CHANGE = (text, id) => `This app already works: every gate passes. The person who runs it asks for this change (rule ${id}):

"${text}"

Make exactly that change and nothing else. Keep every existing rule, command, field and screen unless the change says otherwise. Records made by the current version are replayed into the new one: keep existing command names and their fields as they are, and add any new field with a sensible default (or optional) rather than renaming or removing one. Update the stories and the screens (ui/app.json) to match, and keep every gate passing. Write a story named "[${id}] ..." that shows the change working: every rule id listed above needs a passing story named with it.`;

const REPROVE = `This app already works: every gate passes and an attack script has tested it. Change nothing people can see or do. Your one job: make its rules PROVED for every case instead of only checked. Follow "Shapes that prove": take every list out of aggregate state (fixed fields for a few named parts; one small aggregate per booking/claim/hold/reservation with a counter on the parent), use a Domain.Decision for a step that changes several records, key two-part records with pairKey, store both parts and check them, and guard every counter. Keep every command name and its input fields exactly as they are (the screens and the payment rules send them), keep every rejection a person can meet, keep every rule at least as strong, keep a story for every decision id passing (update the events they expect), and keep ui/app.json working (fold the new events into the same views and columns). Run check, then prove.`;

// ---------- on Cloudflare's runtime (alchemy dev: workerd, Durable Objects, KV, on this machine) ----------
// The same Worker and Alchemy stack a deploy would create, run locally. Nothing reaches Cloudflare.
// Sign-in links are signed with a throwaway local secret, so the studio can hand them out.
const CF_SECRET = randomUUID() + randomUUID();
const cfPort = (p) => { const used = new Set(list().map((x) => x.cloud?.port).filter(Boolean)); if (p.cloud?.port) return p.cloud.port; for (let port = 9001; port < 9099; port++) if (!used.has(port)) return port; throw new Error("no free port"); };
async function startCloudflare(p) {
  if (!p.dir || !fs.existsSync(p.dir)) throw new Error("build it first");
  const app = path.join(DATA, "cf", p.id), T = path.join(ROOT, "engine/template");
  fs.rmSync(app, { recursive: true, force: true }); fs.mkdirSync(app, { recursive: true });
  for (const d of ["src", "ui"]) fs.cpSync(path.join(p.dir, d), path.join(app, d), { recursive: true });
  // The fixed server files are today's template, never the model's: the deploy runs exactly these.
  fs.cpSync(path.join(T, "server"), path.join(app, "server"), { recursive: true });
  fs.copyFileSync(path.join(T, "alchemy.run.ts"), path.join(app, "alchemy.run.ts"));
  const owner = ownerEmail();
  const rules = { title: p.ui?.brand?.name ?? "App", brief: p.brief, rules: p.decisions.map((d) => ({ id: d.id, branch: d.branch, story: d.story, always: d.always, refusal: d.refusal })), ui: p.ui,
    assets: Object.fromEntries(Object.entries(p.assets ?? {}).filter(([k]) => /^[a-z]+$/.test(k))),
    proof: (p.report?.rules ?? []).map((r) => ({ name: r.name, kind: r.kind, standing: r.standing })),
    auth: { project: "local-" + p.id, secret: CF_SECRET, relay: "http://relay.invalid/app-mail", owner }, files: null };
  fs.writeFileSync(path.join(app, "server/rules.json"), JSON.stringify(rules));
  execFileSync("node", [path.join(app, "server/pack.mjs")]);
  fs.chmodSync(app, 0o755);
  const port = cfPort(p), name = "choony-cf-" + p.id;
  try { execFileSync("docker", ["rm", "-f", name], { stdio: "ignore" }); } catch {}
  emit(p, { type: "thinking", what: "starting the app on Cloudflare's runtime (alchemy dev)" });
  // alchemy dev listens on 127.0.0.1 only and has no setting for it, so a small relay inside the
  // container (0.0.0.0:1338 -> 127.0.0.1:1337) is what Docker's port forward reaches.
  execFileSync("docker", ["run", "-d", "--name", name, "-p", `127.0.0.1:${port}:1338`, "-e", "ALCHEMY_TELEMETRY_DISABLED=1", "-e", "DO_NOT_TRACK=1",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "1g", "--pids-limit", "256",
    "-v", `${app}/src:/app/template/src:ro`, "-v", `${app}/server:/app/template/server:ro`, "-v", `${app}/ui:/app/template/ui:ro`, "-v", `${app}/alchemy.run.ts:/app/template/alchemy.run.ts:ro`,
    "-w", "/app/template", IMAGE, "sh", "-c", "node -e \"const n=require('net');n.createServer(c=>{const s=n.connect(1337,'127.0.0.1');c.pipe(s).pipe(c);s.on('error',()=>c.destroy());c.on('error',()=>s.destroy())}).listen(1338,'0.0.0.0')\" & exec npx alchemy dev --stage local --no-input"]);
  let ok = false;
  for (let i = 0; i < 90 && !ok; i++) { await new Promise((r) => setTimeout(r, 1000)); try { ok = (await fetch(`http://127.0.0.1:${port}/manifest.json`)).ok; } catch {} }
  const logs = (() => { try { return execFileSync("docker", ["logs", name], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return String(e.stdout ?? "") + String(e.stderr ?? ""); } })();
  const resources = [...logs.matchAll(/\[([A-Za-z0-9_.-]+)\] created \(local\)/g)].map((m) => m[1]);
  const errors = logs.split("\n").filter((l) => /ERROR/.test(l)).slice(0, 3).map((l) => l.replace(/^\[[\d:.]+\] /, "").slice(0, 240));
  // What the model asks Cloudflare for: one Durable Object instance per record, under one class per model.
  const aggregates = [...String(p.files?.["src/App.model.ts"] ?? "").matchAll(/Domain\.Aggregate\("([A-Za-z0-9_]+)"/g)].map((m) => m[1]);
  const decisions = [...String(p.files?.["src/App.model.ts"] ?? "").matchAll(/Domain\.Decision\(([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  p.cloud = { port, url: `http://127.0.0.1:${port}`, ok, resources, aggregates, decisions, roles: p.ui?.roles ?? [], errors, at: Date.now(), owner };
  save(p); emit(p, { type: "cloud", ok }); emit(p, { type: "thinking", what: "" });
  if (!ok) throw new Error("the app did not start on workerd: " + (errors[0] ?? "see docker logs " + name));
}
function cfLink(p, email, name) {
  const x = Math.floor(Date.now() / 1000) + 600;
  const t = createHmac("sha256", CF_SECRET).update(`l|${email}|${name}|${x}`).digest("hex");
  return `${p.cloud.url}/auth/link?e=${encodeURIComponent(email)}&n=${encodeURIComponent(name)}&x=${x}&t=${t}`;
}

// ---------- running apps: what is up, stop/start, stopped when idle ----------
const appNames = () => { try { return execFileSync("docker", ["ps", "--format", "{{.Names}}"], { encoding: "utf8" }).split("\n").filter((n) => n.startsWith("choony-app-")).map((n) => n.slice(11)); } catch { return []; } };
const isUp = (id) => appNames().includes(id);
function stopPreview(p) { try { execFileSync("docker", ["rm", "-f", "choony-app-" + p.id], { stdio: "ignore" }); } catch {} }
function appUsage() {
  try { return Object.fromEntries(execFileSync("docker", ["stats", "--no-stream", "--format", "{{.Name}}\t{{.MemUsage}}\t{{.NetIO}}"], { encoding: "utf8" }).split("\n").filter((l) => l.startsWith("choony-app-"))
    .map((l) => { const [n, mem, net] = l.split("\t"); return [n.slice(11), { mem: mem.split(" / ")[0], net }]; })); } catch { return {}; }
}
// An open app page asks for fresh data every few seconds, so its network count moves; one that
// has not moved for CHOONY_IDLE_MINUTES (default 30) is stopped. Opening it again starts it.
const IDLE_MS = Number(process.env.CHOONY_IDLE_MINUTES ?? 30) * 60000, seen = new Map();
setInterval(() => {
  if (!IDLE_MS) return;
  const u = appUsage(), now = Date.now();
  for (const [id, x] of Object.entries(u)) {
    const last = seen.get(id);
    if (!last || last.net !== x.net) { seen.set(id, { net: x.net, at: now }); continue; }
    if (now - last.at > IDLE_MS && !busy.has(id)) { const p = load(id); if (p) { stopPreview(p); seen.delete(id); console.log("stopped idle app", id); } }
  }
}, 120000).unref();

// ---------- preview (the built app, in a locked-down container on localhost) ----------
function freePort() { const used = new Set(list().map((x) => x.preview?.port).filter(Boolean)); for (let port = 8901; port < 8999; port++) if (!used.has(port)) return port; throw new Error("no free port"); }
async function startPreview(p) {
  if (!p.dir || !fs.existsSync(p.dir)) throw new Error("no build to preview");
  // A fresh folder every start: Docker's file sharing on macOS can hand a new container the stale
  // view of a folder that was just deleted and recreated at the same path (an empty src/).
  const root = path.join(DATA, "apps", p.id), app = path.join(root, String(Date.now()));
  fs.mkdirSync(root, { recursive: true });
  for (const old of fs.readdirSync(root)) fs.rmSync(path.join(root, old), { recursive: true, force: true });
  fs.mkdirSync(app, { recursive: true });
  for (const d of ["src", "server", "ui"]) fs.cpSync(path.join(p.dir, d), path.join(app, d), { recursive: true });
  // server/ is ours, never the model's: always today's whole folder, so a fix reaches old builds and
  // today's preview.ts finds every file it imports (an app built before more.ts existed crashed on start).
  // assets.ts is made again by pack.mjs below.
  fs.cpSync(path.join(ROOT, "engine/template/server"), path.join(app, "server"), { recursive: true, filter: (f) => path.basename(f) !== "assets.ts" });
  fs.copyFileSync(path.join(ROOT, "engine/preview/preview.ts"), path.join(app, "server/preview.ts"));
  const rules = { title: p.ui?.brand?.name ?? "App", brief: p.brief, rules: p.decisions.map((d) => ({ id: d.id, branch: d.branch, story: d.story, always: d.always, refusal: d.refusal })), ui: p.ui, assets: p.assets ?? {},
    proof: (p.report?.rules ?? []).map((r) => ({ name: r.name, kind: r.kind, standing: r.standing, seen: r.seen, depth: r.depth })) };
  fs.writeFileSync(path.join(app, "server/rules.json"), JSON.stringify(rules));
  execFileSync("node", [path.join(app, "server/pack.mjs")]);
  const port = p.preview?.port ?? freePort(), name = "choony-app-" + p.id;
  try { execFileSync("docker", ["rm", "-f", name], { stdio: "ignore" }); } catch {}
  // The team (who holds which role) outlives a restart: the one writable place the preview gets.
  const keep = path.join(DATA, "keep", p.id); fs.mkdirSync(keep, { recursive: true }); fs.chmodSync(keep, 0o777);
  execFileSync("docker", ["run", "-d", "--name", name, "-p", `127.0.0.1:${port}:8899`, "-e", "PORT=8899", "-e", "PREVIEW_DATA=/data", "-v", `${keep}:/data`, "-e", `PREVIEW_OWNER=${ownerEmail()}`,
    "--user", "65534", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "512m", "--pids-limit", "128",
    "-v", `${app}/src:/app/template/src:ro`, "-v", `${app}/server:/app/template/server:ro`, "-v", `${app}/ui:/app/template/ui:ro`, "-w", "/app/template", IMAGE, "node", "server/preview.ts"]);
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { await new Promise((r) => setTimeout(r, 500)); try { up = (await fetch(`http://127.0.0.1:${port}/manifest.json`)).ok; } catch {} if (!up && !isUp(p.id)) break; }
  p.preview = { port, url: `http://127.0.0.1:${port}` }; save(p);
  if (!up) {
    let log = ""; try { log = execFileSync("docker", ["logs", "--tail", "40", name], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { log = String(e.stderr ?? ""); }
    stopPreview(p);
    const why = log.split("\n").find((l) => /Error|Cannot|not found/i.test(l))?.trim();
    throw new Error("the app did not start" + (why ? ": " + why.slice(0, 200) : ""));
  }
  emit(p, { type: "preview", url: p.preview.url });
}

// ---------- health ----------
async function health() {
  const s = S.load(), ep = S.endpoints(s);
  const out = { model: MODEL, llm: LLM, engine: ENGINE_NAME, setup: s.done, provider: ep.build.preset, owner: s.owner.email || "owner@local.test" };
  // A server on this machine or network is asked if it is up; a hosted provider is not called in
  // the background (its Test button in Settings does that), so it counts as up once it has a key.
  const local = /^http:\/\/(127\.|localhost|10\.|192\.168\.|100\.|\[::1\])/.test(ep.build.url);
  if (local) {
    try { const r = await fetch(ENGINE ? ENGINE + "/health" : ep.build.url + "/models", { signal: AbortSignal.timeout(3000), headers: ep.build.key ? { authorization: `Bearer ${ep.build.key}` } : {} }); out.modelServer = r.ok; } catch { out.modelServer = false; }
  } else out.modelServer = !!ep.build.url && !!ep.build.key;
  try { execFileSync("docker", ["info"], { stdio: "ignore", timeout: 8000 }); out.docker = true; } catch { out.docker = false; }
  try { execFileSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore" }); out.image = true; } catch { out.image = false; }
  out.template = fs.existsSync(path.join(ROOT, "engine/template/node_modules/@alchemy.run/domain"));
  out.images = imageryAvailable();
  out.ok = out.modelServer && out.docker && out.image && out.template;
  return out;
}

// ---------- http ----------
const send = (res, code, body, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const bodyOf = async (req) => { let b = ""; for await (const c of req) b += c; try { return JSON.parse(b || "{}"); } catch { return {}; } };
const bg = (p, fn) => { if (busy.has(p.id)) throw new Error("this project is busy"); busy.add(p.id);
  fn().catch((e) => { console.error(e); emit(p, { type: "error", msg: String(e.message ?? e).slice(0, 400) }); status(p, p.status === "building" ? "stopped" : p.status); }).finally(() => busy.delete(p.id)); };

// Live progress: a turn waits for Qwen's whole reply (the first one writes the app, 10-20 minutes),
// so read the engine's /slots every 4 s and tell open pages how far the writing has got. Not saved.
// llama.cpp gives n_decoded per slot; some builds also give each slot's live tok_s and `generated`.
let lastTok = 0, lastAt = Date.now(), lastWriting = null, speed = null;
setInterval(async () => {
  if (!ENGINE) return; // only a llama.cpp-style server reports its slots
  try {
    const slots = await (await fetch(ENGINE + "/slots", { signal: AbortSignal.timeout(3000) })).json();
    const on = slots.filter((x) => x.is_processing), tokens = on.reduce((n, x) => n + (x.generated ?? x.next_token?.[0]?.n_decoded ?? 0), 0);
    const now = Date.now(), live = on.some((x) => typeof x.tok_s === "number");
    const tps = live ? Math.round(on.reduce((n, x) => n + (x.tok_s ?? 0), 0)) : tokens >= lastTok ? Math.round(((tokens - lastTok) * 1000) / (now - lastAt)) : null;
    lastTok = tokens; lastAt = now;
    const best = Math.max(speed?.best ?? 0, tps ?? 0);
    speed = { engine: ENGINE_NAME, slots: slots.length, writing: on.length, tps, best, t: now };
    if (!busy.size) return;
    const ev = { type: "writing", tokens, replies: on.length, jobs: busy.size, tps, engine: ENGINE_NAME, t: now };
    lastWriting = ev;
    for (const id of busy) for (const r of streams.get(id) ?? []) r.write(`data: ${JSON.stringify(ev)}\n\n`);
  } catch { speed = speed && { ...speed, writing: 0, tps: null, down: true }; }
}, 4000);

// The studio listens on this machine only, but any web page you open could still try to reach
// it. So: the Host must be this machine (stops DNS rebinding), and anything that changes something
// must be JSON from the studio's own page (another site cannot send JSON without asking first,
// and the studio never says yes).
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);
// Your own devices on Tailscale (private to your tailnet, never the internet): `tailscale serve`
// passes https://<this-mac>.ts.net to the studio, and each app preview gets its own port there.
const TAILNET = (process.env.CHOONY_TAILNET_HOST ?? "").trim().toLowerCase().replace(/\.$/, "");
if (TAILNET) HOSTS.add(TAILNET);
const TS_BIN = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "tailscale"].find((b) => { try { execFileSync(b, ["version"], { stdio: "ignore" }); return true; } catch { return false; } });
function tailnetServe(port) {
  if (!TAILNET || !TS_BIN) return null;
  try { execFileSync(TS_BIN, ["serve", "--bg", `--https=${port}`, `http://127.0.0.1:${port}`], { stdio: "ignore" }); return `https://${TAILNET}:${port}`; } catch { return null; }
}
function refused(req) {
  if (!HOSTS.has(String(req.headers.host ?? ""))) return "wrong host";
  if (req.method === "GET" || req.method === "HEAD") return null;
  const o = req.headers.origin;
  if (o && !HOSTS.has(String(o).replace(/^https?:\/\//, ""))) return "wrong origin";
  if (!/^application\/json\b/.test(String(req.headers["content-type"] ?? ""))) return "JSON only";
  return null;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), parts = url.pathname.split("/").filter(Boolean);
  const no = refused(req); if (no) return send(res, 403, { error: no });
  try {
    // ---------- settings ----------
    if (url.pathname === "/api/settings" && req.method === "GET") return send(res, 200, S.publicView());
    if (url.pathname === "/api/settings" && req.method === "POST") { const v = S.update(await bodyOf(req)); applySettings(); return send(res, 200, v); }
    // ---------- domains: buy or add one on the owner's Cloudflare account, then connect it to an app ----------
    if (url.pathname === "/api/domains" && req.method === "GET") {
      const apps = list().filter((p) => D.appSecrets(p.id).script).map((p) => ({ id: p.id, name: p.ui?.brand?.name ?? p.title ?? p.id, domain: D.appSecrets(p.id).domain?.hostname ?? null }));
      return send(res, 200, { domains: await DOM.list(S.load()), apps });
    }
    if (url.pathname === "/api/domains/search" && req.method === "POST") return send(res, 200, await DOM.search(S.load(), (await bodyOf(req)).q));
    if (url.pathname === "/api/domains/buy" && req.method === "POST") { const b = await bodyOf(req); return send(res, 200, await DOM.register(S.load(), { name: b.name, confirm: b.confirm, nonRefundable: b.nonRefundable })); }
    if (url.pathname === "/api/domains/status" && req.method === "GET") return send(res, 200, await DOM.status(S.load(), String(url.searchParams.get("name") ?? "").toLowerCase()));
    if (url.pathname === "/api/domains/add" && req.method === "POST") return send(res, 200, await DOM.addExisting(S.load(), (await bodyOf(req)).name));
    if (url.pathname === "/api/domains/connect" && req.method === "POST") {
      const b = await bodyOf(req), p = load(String(b.app ?? ""));
      if (!p) return send(res, 404, { error: "no such app" });
      const out = await D.attachDomain(p, S.load(), b.hostname);
      if (p.deployment) { p.deployment = { ...p.deployment, domain: out.hostname }; save(p); }
      return send(res, 200, out);
    }
    if (url.pathname === "/api/email/enable" && req.method === "POST") return send(res, 200, await D.enableEmail(S.load()));
    if (url.pathname === "/api/keys.md") return send(res, 200, S.keysMarkdown(), "text/markdown; charset=utf-8");
    if (url.pathname === "/api/settings/test" && req.method === "POST") {
      // Tests the values in the form, falling back to the saved ones for a secret left blank.
      const b = await bodyOf(req), s = S.load(), what = String(b.what ?? "");
      const pick = (v, saved) => (typeof v === "string" && v.trim() ? v.trim() : saved);
      if (what === "build" || what === "interview") {
        const cur = s.model[what], f = b.values ?? {};
        const preset = f.preset ?? cur.preset;
        return send(res, 200, await checks.testModel({ url: String(pick(f.url, cur.url)).replace(/\/+$/, ""), model: pick(f.model, cur.model), key: pick(f.key, preset === cur.preset ? cur.key : ""), flavor: S.PRESETS.find((x) => x.id === preset)?.flavor ?? "openai-compatible" }));
      }
      if (what === "deploy") return send(res, 200, await checks.testCloudflare({ accountId: pick(b.values?.accountId, s.deploy.accountId), apiToken: pick(b.values?.apiToken, s.deploy.apiToken) }));
      if (what === "domains") { const t = { ...s, domains: { ...s.domains, apiToken: pick(b.values?.apiToken, s.domains.apiToken) } }; return send(res, 200, await DOM.test(t)); }
      if (what === "email" && (b.values?.provider ?? s.email.provider) === "cloudflare") return send(res, 200, await D.emailStatus({ ...s, email: { ...s.email, from: pick(b.values?.from, s.email.from) } }));
      if (what === "email") return send(res, 200, await checks.testResend({ resendKey: pick(b.values?.resendKey, s.email.resendKey), from: pick(b.values?.from, s.email.from) }));
      if (what === "payments") return send(res, 200, await checks.testStripe({ stripeKey: pick(b.values?.stripeKey, s.payments.stripeKey) }));
      return send(res, 400, { error: "nothing to test" });
    }
    if (url.pathname === "/" ) return send(res, 200, fs.readFileSync(path.join(ROOT, "studio/ui.html")), "text/html; charset=utf-8");
    if (url.pathname === "/api/health") return send(res, 200, await health());
    if (url.pathname === "/api/speed") return send(res, 200, speed ?? { engine: ENGINE_NAME, tps: null });
    if (url.pathname === "/report") return send(res, 200, fs.readFileSync(path.join(ROOT, "studio/report.html")), "text/html; charset=utf-8");
    if (url.pathname === "/api/report") {
      const atk = (id) => { const f = path.join(DATA, "attacks", id + ".json"); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; };
      return send(res, 200, { model: MODEL, apps: list().map((p) => ({ ...summary(p), rules: (p.report?.rules ?? []).map((r) => ({ name: r.name, standing: r.standing })), decisions: p.decisions.map((d) => ({ q: d.question, a: d.answer.split(":")[0], rule: d.always ?? d.story, kind: d.kind })), attack: atk(p.id) })),
        baseline: JSON.parse(fs.readFileSync(path.join(ROOT, "studio/baseline.json"), "utf8")) });
    }
    if (url.pathname === "/api/showcase") {
      // About 14 lines of the domain model around its first invariant: real code, not a mock-up.
      const excerpt = (src) => { const L = src.split("\n"), i = L.findIndex((l) => /invariant|Domain\.Rule|Domain\.Invariant/i.test(l)); if (i < 0) return ""; const a = Math.max(0, i - 3); return L.slice(a, a + 14).join("\n").slice(0, 1400); };
      // The landing gallery: what each green app proves, from its own proof report and its saved attack run.
      const atk = (id) => { const f = path.join(DATA, "attacks", id + ".json"); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; };
      const apps = list().filter((p) => p.status === "green").map((p) => {
        const a = atk(p.id), steps = a?.steps ?? [], races = a?.races ?? [], ui = JSON.stringify(p.ui ?? {});
        const st = (k) => (p.report?.rules ?? []).filter((r) => r.standing === k).length;
        const b = p.ui?.brand ?? {};
        return { id: p.id, title: b.name ?? p.brief.slice(0, 40), tagline: b.tagline ?? "", accent: b.accent ?? "#90f030", look: b.theme?.look ?? null,
          brief: p.brief, decisions: p.decisions.length, rules: { proved: st("proved"), checked: st("checked"), reached: st("reached"), total: (p.report?.rules ?? []).length },
          attacks: a ? { pass: steps.filter((x) => x.pass).length + races.filter((x) => x.pass).length, total: steps.length + races.length, races: races.length, at: a.at,
            fails: [...steps, ...races].filter((x) => !x.pass).map((x) => x.label), sample: steps.filter((x) => x.pass && /refused|40[13]/.test(String(x.expect))).slice(0, 3).map((x) => x.label) } : null,
          roles: p.ui?.roles ?? [], paid: /"price"\s*:\s*\{/.test(ui), private: /"private"\s*:\s*true/.test(ui),
          hero: p.assets?.hero ? `/api/p/${p.id}/img/hero` : null, cloud: p.cloud ? { ok: !!p.cloud.ok, resources: p.cloud.resources?.length ?? 0, objects: p.cloud.aggregates?.length ?? 0 } : null, builds: p.stats?.builds ?? 1, turns: p.stats?.turns ?? null, preview: p.preview?.url ?? null,
          cost: Number(p.stats?.cost ?? 0), models: p.stats?.models ?? [], buildMs: p.stats?.buildMs ?? 0, tokensOut: p.stats?.tokensOut ?? 0,
          // For the landing's proof console: the strongest rules with how far the solver searched, and one real rule from the model's source.
          top: (p.report?.rules ?? []).filter((r) => r.standing === "proved" || r.standing === "checked").sort((x, y) => (y.seen ?? 0) - (x.seen ?? 0)).slice(0, 4).map((r) => ({ name: r.name, kind: r.kind, standing: r.standing, seen: r.seen ?? 0, depth: r.depth ?? 0 })),
          code: excerpt(p.files?.["src/App.model.ts"] ?? "") };
      });
      return send(res, 200, { apps });
    }
    if (url.pathname === "/api/projects" && req.method === "GET") return send(res, 200, list().map(summary));
    if (url.pathname === "/api/running") {
      const u = appUsage();
      return send(res, 200, { idleMinutes: IDLE_MS / 60000, apps: Object.keys(u).map((id) => { const p = load(id); return { id, title: p?.ui?.brand?.name ?? id, url: p?.preview?.url ?? null, mem: u[id].mem }; }) });
    }
    if (url.pathname === "/api/running/stop-all" && req.method === "POST") { for (const id of appNames()) { const p = load(id); if (p) stopPreview(p); } return send(res, 200, { ok: true }); }
    // Open an app: started first if it was stopped (its data comes back from its journal).
    if (parts[0] === "open" && parts[1] && req.method === "GET") {
      if (req.headers["sec-fetch-site"] === "cross-site") return send(res, 403, { error: "open it from the studio" });
      const p = load(parts[1]); if (!p || p.status !== "green") return send(res, 404, { error: "no such app" });
      if (!p.preview || !isUp(p.id)) await startPreview(p);
      const remote = TAILNET && String(req.headers.host ?? "") === TAILNET ? tailnetServe(p.preview.port) : null;
      res.writeHead(302, { location: remote ?? p.preview.url }); return res.end();
    }
    if (url.pathname === "/api/projects" && req.method === "POST") {
      const b = await bodyOf(req); const brief = String(b.brief ?? "").trim().slice(0, 1000);
      if (brief.length < 15) return send(res, 400, { error: "describe the app in a sentence or two" });
      const p = save({ id: randomUUID().replace(/-/g, "").slice(0, 8), brief, created: Date.now(), decisions: [], status: "interview", events: [] });
      bg(p, () => (b.auto ? ask(p).then(() => autoAnswer(p)).then(() => runBuild(p)) : ask(p)));
      return send(res, 200, summary(p));
    }
    if (parts[0] === "api" && parts[1] === "p" && parts[2]) {
      const p = load(parts[2]); if (!p) return send(res, 404, { error: "no such project" });
      const act = parts[3];
      if (!act) return send(res, 200, { ...p, files: undefined, events: undefined, assetsPrev: Object.fromEntries(Object.entries(p.assetsPrev ?? {}).map(([k, v]) => [k, !!v])), versions: (p.versions ?? []).map((v) => ({ at: v.at, label: v.label })), replay: (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, "keep", p.id, "replay.json"), "utf8")); } catch { return null; } })(), busy: busy.has(p.id), running: !!p.preview && isUp(p.id), deploy: { needs: D.needsOf(p), blockers: D.blockers(p, S.load()), stage: D.appSecrets(p.id).stage ?? null } });
      if (act === "events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        for (const ev of p.events ?? []) res.write(`data: ${JSON.stringify(ev)}\n\n`);
        // A page that opens mid-turn sees how far Qwen has got at once, not after the next poll.
        if (busy.has(p.id) && lastWriting) res.write(`data: ${JSON.stringify(lastWriting)}\n\n`);
        if (!streams.has(p.id)) streams.set(p.id, new Set()); streams.get(p.id).add(res);
        req.on("close", () => streams.get(p.id)?.delete(res)); return;
      }
      if (act === "img") { const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(p.assets?.[parts[4]] ?? ""); if (!m) return send(res, 404, { error: "no such image" });
        res.writeHead(200, { "content-type": m[1], "cache-control": "max-age=3600" }); return res.end(Buffer.from(m[2], "base64")); }
      if (act === "cloudflare") { bg(p, () => startCloudflare(p)); return send(res, 200, { ok: true }); }
      if (act === "cflink") { if (!p.cloud) return send(res, 400, { error: "start it first" }); const e = String(url.searchParams.get("email") ?? "").toLowerCase(), n = String(url.searchParams.get("name") ?? "").slice(0, 40); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || !n) return send(res, 400, { error: "email and name" }); return send(res, 200, { url: cfLink(p, e, n) }); }
      if (act === "files") return send(res, 200, p.files ?? {});
      const b = await bodyOf(req);
      if (act === "answer") { bg(p, () => answer(p, b.text ?? pick(p.pending))); return send(res, 200, { ok: true }); }
      if (act === "auto") { bg(p, async () => { await autoAnswer(p); if (b.build) await runBuild(p); }); return send(res, 200, { ok: true }); }
      if (act === "enough") { p.pending = null; status(p, "ready"); return send(res, 200, { ok: true }); }
      if (act === "cancel") { ctl.get(p.id)?.abort(); return send(res, 200, { ok: true }); }
      if (act === "build") { bg(p, () => runBuild(p)); return send(res, 200, { ok: true }); }
      // Same app, same rules, same screens: reshape the model so its rules are proved, not only checked.
      if (act === "reprove") { if (!p.files) return send(res, 400, { error: "build it first" }); bg(p, () => runBuild(p, REPROVE, { imagery: false, noLock: true, keepOnFail: true, maxTurns: 24 })); return send(res, 200, { ok: true }); }
      if (act === "preview") { bg(p, () => startPreview(p)); return send(res, 200, { ok: true }); }
      if (act === "stop") { stopPreview(p); return send(res, 200, { ok: true }); }
      // The native app (iPhone, iPad, Mac): an Exact project over this app's server, checked with Exact's tools.
      // It talks to the deployed app when there is one, else to the preview on this machine.
      if (act === "exact") {
        if (p.status !== "green" || !p.files) return send(res, 400, { error: "build the app first" });
        bg(p, async () => {
          if (!p.preview || !isUp(p.id)) await startPreview(p);
          const root = path.join(DATA, "apps", p.id), latest = fs.readdirSync(root).sort().at(-1);
          const api = p.deployment?.domain ? `https://${p.deployment.domain}` : (p.deployment?.url || p.preview.url).replace(/\/$/, "");
          const { translate } = await import("../engine/exact/translate.mjs"), { check } = await import("../engine/exact/check.mjs");
          emit(p, { type: "exact", stage: "export", api });
          const r = translate({ appDir: path.join(root, latest), api, out: path.join(DATA, "exports", p.id, "exact") });
          emit(p, { type: "exact", stage: "check" });
          const c = check(r.out, { tests: b.tests === true });
          p.exact = { dir: r.out, api, at: Date.now(), ok: c.ok, compile: c.compile.ok, errors: c.compile.ok ? [] : c.compile.errors.slice(0, 5), tests: c.tests ? { passed: c.tests.passed, failed: c.tests.failed } : null };
          save(p); emit(p, { type: "exact", stage: "done", ...p.exact });
        });
        return send(res, 200, { ok: true });
      }
      // Change a working app: every current rule stays locked unless the person says the change replaces one.
      if (act === "change") {
        const text = String(b.text ?? "").trim().slice(0, 800);
        if (p.status !== "green" || !p.files) return send(res, 400, { error: "only a finished app can be changed" });
        if (text.length < 8) return send(res, 400, { error: "describe the change in a sentence" });
        if (busy.has(p.id)) return send(res, 400, { error: "this app is already being built" });
        const replaces = b.replacesRule === true;
        p.lock = replaces ? undefined : p.report?.lock;
        // The change is a rule from the start, so the builder writes its story in this build; a failed change takes it back out.
        const before = p.decisions, id = `c${before.length + 1}`;
        p.decisions = [...before, { id, branch: "change", question: "A change you asked for", answer: text, always: text, kind: "change" }];
        bg(p, () => runBuild(p, CHANGE(text, id), { decisionsBefore: before.length, onFail: () => { p.decisions = before; save(p); }, imagery: false, noLock: replaces, keepOnFail: true, maxTurns: 30, label: `before: ${text.slice(0, 60)}`,
          failMsg: (r) => `the change did not pass every check${r.rule ? ` (it would break the rule "${String(r.rule).split(".").pop()}")` : ""}; the app is unchanged` }));
        return send(res, 200, { ok: true });
      }
      if (act === "undo") {
        const v = (p.versions ?? []).at(-1);
        if (!v || busy.has(p.id)) return send(res, 400, { error: "there is no earlier version" });
        const { dir } = makeJob(v.files);
        Object.assign(p, { dir, files: v.files, ui: v.ui, report: v.report, decisions: p.decisions.slice(0, v.decisions), versions: p.versions.slice(0, -1) }); save(p);
        bg(p, () => startPreview(p));
        return send(res, 200, { ok: true });
      }
      // Deploy to the owner's Cloudflare account. The page asks the person to type the app's name first.
      if (act === "deploy") {
        if (b.confirm !== "deploy") return send(res, 400, { error: "type deploy to confirm" });
        const bad = D.blockers(p, S.load()); if (bad.length) return send(res, 400, { error: bad.join(" ") });
        bg(p, async () => { const d = await D.deploy(p, S.load(), { stage: b.stage, emit: (e) => emit(p, e) }); p.deployment = d; save(p); emit(p, { type: "deployed", url: d.url, live: d.live }); });
        return send(res, 200, { ok: true });
      }
      if (act === "undeploy") {
        if (b.confirm !== "take down") return send(res, 400, { error: "type take down to confirm" });
        bg(p, async () => { await D.undeploy(p, S.load(), { emit: (e) => emit(p, e) }); p.deployment = null; save(p); emit(p, { type: "deployed", url: null }); });
        return send(res, 200, { ok: true });
      }
      // A domain on the owner's own Cloudflare account, pointed at the deployed app (nothing is bought).
      if (act === "zones") { if (!D.appSecrets(p.id).script) return send(res, 400, { error: "deploy the app first" }); return send(res, 200, { zones: await D.zones(S.load()), domain: D.appSecrets(p.id).domain ?? null }); }
      if (act === "domain" && req.method === "POST") {
        const out = b.remove ? await D.detachDomain(p, S.load()) : await D.attachDomain(p, S.load(), b.hostname);
        if (p.deployment) { p.deployment = { ...p.deployment, domain: b.remove ? null : out.hostname }; save(p); }
        return send(res, 200, out);
      }
      // Brand: name, tagline, colour and look, written into the app's own screens file too (no rebuild needed).
      if (act === "brand" && req.method === "POST") {
        const LOOKS = ["editorial", "bold", "night", "soft", "ledger", "market", "civic", "gallery"];
        const br = { ...(p.ui?.brand ?? {}) };
        if (b.name !== undefined) { const v = String(b.name).trim(); if (v.length < 2 || v.length > 40) return send(res, 400, { error: "the name needs 2 to 40 characters" }); br.name = v; }
        if (b.tagline !== undefined) br.tagline = String(b.tagline).trim().slice(0, 90);
        if (b.accent !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(String(b.accent))) return send(res, 400, { error: "the colour must look like #3e7c4f" }); br.accent = String(b.accent).toLowerCase(); }
        if (b.look !== undefined) { if (!LOOKS.includes(b.look)) return send(res, 400, { error: "unknown look" }); br.theme = { look: b.look }; }
        p.ui = { ...(p.ui ?? {}), brand: br };
        if (p.files?.["ui/app.json"]) { try { const u = JSON.parse(p.files["ui/app.json"]); u.brand = { ...(u.brand ?? {}), ...br }; p.files = { ...p.files, "ui/app.json": JSON.stringify(u, null, 2) }; } catch {} }
        if (p.dir && fs.existsSync(path.join(p.dir, "ui/app.json"))) { try { const u = JSON.parse(fs.readFileSync(path.join(p.dir, "ui/app.json"), "utf8")); u.brand = { ...(u.brand ?? {}), ...br }; fs.writeFileSync(path.join(p.dir, "ui/app.json"), JSON.stringify(u, null, 2)); } catch {} }
        save(p); bg(p, () => startPreview(p)); return send(res, 200, { ok: true, brand: br });
      }
      // The logo and the top picture: upload your own, make one from a prompt, remove (logo), or put the last one back.
      if (act === "asset" && req.method === "POST") {
        const kind = String(b.kind ?? ""); if (!["logo", "hero"].includes(kind)) return send(res, 400, { error: "unknown picture" });
        const prev = p.assets?.[kind] ?? null, set = (v) => { p.assetsPrev = { ...(p.assetsPrev ?? {}), [kind]: prev }; p.assets = { ...(p.assets ?? {}) }; if (v) p.assets[kind] = v; else delete p.assets[kind]; save(p); bg(p, () => startPreview(p)); };
        if (b.restore) { const back = p.assetsPrev?.[kind]; if (back === undefined) return send(res, 400, { error: "nothing to put back" }); set(back); return send(res, 200, { ok: true }); }
        if (b.remove) { set(null); return send(res, 200, { ok: true }); }
        if (b.data) {
          const m = /^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data));
          if (!m) return send(res, 400, { error: "use a PNG, JPEG or WebP picture" });
          const bytes = Buffer.from(m[3], "base64"), max = kind === "logo" ? 400_000 : 2_500_000;
          if (bytes.length > max) return send(res, 400, { error: `that picture is too big (at most ${Math.round(max / 1000)} KB)` });
          const sig = bytes.subarray(0, 12).toString("hex");
          if (!(/^89504e47/.test(sig) || /^ffd8ff/.test(sig) || /^52494646.{8}57454250/.test(sig))) return send(res, 400, { error: "that file is not a picture" });
          set(`data:${m[1]};base64,${m[3]}`); return send(res, 200, { ok: true });
        }
        if (b.prompt) {
          const v = await makeImage(kind, b.prompt, p.ui?.brand ?? {});
          p.ui = { ...(p.ui ?? {}), brand: { ...(p.ui?.brand ?? {}), [kind]: String(b.prompt).slice(0, 900) } };
          set(v); return send(res, 200, { ok: true });
        }
        return send(res, 400, { error: "nothing to do" });
      }
      // Prompt helper: turns a rough idea into a prompt an image model does well with.
      if (act === "refine" && req.method === "POST") {
        const kind = b.kind === "logo" ? "logo" : "hero", idea = String(b.text ?? "").trim().slice(0, 600);
        if (idea.length < 3) return send(res, 400, { error: "write a few words first" });
        const sys = kind === "logo"
          ? "You write prompts for a vector logo model. Output ONE line, under 40 words: the single symbol the mark should show, its shape language and style (flat, geometric, rounded, line), and composition. Never ask for letters, words or text. No preamble, no quotes."
          : "You write prompts for a photo model, for the wide picture at the top of an app's home screen. Output ONE line, under 60 words: subject, setting, time of day and light, camera angle and lens feel, mood, and colours that suit the brand. No faces in close-up, no text, no logos. No preamble, no quotes.";
        const { message } = await chat([{ role: "system", content: sys }, { role: "user", content: `App: ${p.ui?.brand?.name ?? ""} — ${p.ui?.brand?.tagline ?? ""}. Brand colour ${p.ui?.brand?.accent ?? ""}.\nIdea: ${idea}` }], { maxTokens: 400, purpose: "interview" });
        const out = String(message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim().split("\n").filter(Boolean).pop()?.replace(/^["']|["']$/g, "").slice(0, 600) ?? "";
        if (!out) return send(res, 502, { error: "the model gave no prompt; try again" });
        return send(res, 200, { prompt: out });
      }
      if (act === "imagery") {
        if (!imageryAvailable()) return send(res, 400, { error: "images are off: add a fal key in Settings → Images" });
        if (!p.ui?.brand) return send(res, 400, { error: "this app has no brand in its screens" });
        bg(p, async () => { emit(p, { type: "thinking", what: "making the logo and hero image (fal)" }); p.assets = b.art ? { ...(p.assets ?? {}), ...(await makeImagery({ ...p.ui.brand, logo: undefined, hero: undefined }, (e) => emit(p, e), p.ui, p.brief)) } : await makeImagery(p.ui.brand, (e) => emit(p, e), p.ui, p.brief); save(p); emit(p, { type: "thinking", what: "" }); await startPreview(p); });
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { error: "not found" });
  } catch (e) { send(res, 400, { error: String(e.message ?? e) }); }
}).listen(PORT, "127.0.0.1", () => console.log(`Choony studio  http://127.0.0.1:${PORT}${S.load().done ? "" : "   (first run: the setup wizard opens)"}`));
