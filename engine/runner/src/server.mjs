// Proofbox runner: grill, build (streamed), ship and destroy.
// Every caller is checked against the app's PocketBase; only users marked allowed get in.
import { createServer } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { grillStep, questionFromBreak } from "./grill.mjs";
import { build } from "./build.mjs";
import { MODELS } from "./model.mjs";
import { ship, destroy, useBroker } from "./ship.mjs";
import { startBroker } from "./broker.mjs";
import { gatesIn } from "./sandboxed.mjs";
import { makeJob, removeJob, readAgentFiles } from "./workspace.mjs";

const PORT = Number(process.env.PORT ?? 8790);
// Fingerprint of the runner code in this container, so a deploy can be confirmed before testing.
const CODE = createHash("sha1").update(["build.mjs", "server.mjs", "sandboxed.mjs", "ship.mjs"].map((f) => readFileSync(new URL(f, import.meta.url), "utf8")).join("")).digest("hex").slice(0, 8);
const PB = process.env.PROOFBOX_PB_URL ?? "https://proofbox.example.com";
const OPEN = process.env.PROOFBOX_DEV_OPEN === "1";
const ORIGINS = (process.env.PROOFBOX_ORIGINS ?? "https://proofbox.example.com,http://localhost:5173,http://127.0.0.1:5173").split(",");
const MAX_BUILDS = Number(process.env.PROOFBOX_MAX_BUILDS ?? 3);
const MAX_SHIPS = Number(process.env.PROOFBOX_MAX_SHIPS ?? 4);
let building = 0, shipping = 0;

async function whoIs(req) {
  if (OPEN) return { id: "dev", email: "dev@local", allowed: true };
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const r = await fetch(`${PB}/api/collections/users/auth-refresh`, { method: "POST", headers: { Authorization: token } }).catch(() => null);
  if (!r?.ok) return null;
  const { record } = await r.json();
  return record?.allowed ? record : null;
}

// Calls to the app's backend carry the caller's own token. On Cloudflare the Worker adds the
// runner key on the way out (the container never holds it); a local runner may be given one.
const tokenOf = (req) => (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
const backend = (token, path, body) => fetch(`${PB}${path}`, {
  method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
  headers: { Authorization: token, "Content-Type": "application/json", ...(process.env.PROOFBOX_RUNNER_KEY ? { "X-Proof-Runner": process.env.PROOFBOX_RUNNER_KEY } : {}) },
}).catch(() => null);

// The backend decides what a plan allows (and counts free builds), checks the caller owns the
// project, and names the app's stage. The runner never takes a stage from the browser.
async function allowedTo(req, action, project) {
  if (OPEN) return { ok: true, stage: "dev" + String(project || "app").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12), state: {} };
  const r = await backend(tokenOf(req), "/api/proof/can", { action, project });
  if (!r?.ok) return { ok: false, reason: "plan_check_failed" };
  return r.json();
}

// The app's own secret (for its sign-in, mail, uploads and payments), kept by the backend.
async function appSecret(token, project) {
  if (OPEN || !project) return "";
  const r = await backend(token, "/api/proof/app-secret", { project });
  return r?.ok ? (await r.json()).secret ?? "" : "";
}

// What a job ended with goes to the backend from here, so it lands even if nobody is watching.
async function saveResult(token, project, kind, result) {
  if (OPEN || !project) return false;
  for (let i = 0; i < 3; i++) {
    const r = await backend(token, "/api/proof/job-result", { project, kind, result });
    if (r?.ok) return true;
    if (r && r.status < 500) { console.log(`[result] ${kind} ${project}: backend said ${r.status}`); return false; }
    await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
  }
  console.log(`[result] ${kind} ${project}: could not reach the backend`);
  return false;
}

// Per-person limits on the calls that cost model or sandbox time but are not counted as builds.
const used = new Map();
function within(userId, kind, max, windowMs = 3_600_000) {
  const slot = `${userId}:${kind}:${Math.floor(Date.now() / windowMs)}`;
  const n = used.get(slot) ?? 0;
  if (n >= max) return false;
  used.set(slot, n + 1);
  if (used.size > 5000) for (const k of used.keys()) { if (!k.endsWith(`:${Math.floor(Date.now() / windowMs)}`)) used.delete(k); }
  return true;
}

function cors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGINS.includes(o)) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (!process.env.PROOFBOX_SANDBOX_URL) res.setHeader("Access-Control-Allow-Private-Network", "true"); // a public page calling the runner on the Mac
  }
}
const body = (req) => new Promise((resolve, reject) => {
  let s = "";
  req.on("data", (d) => { s += d; if (s.length > 8_000_000) { reject(new Error("too large")); req.destroy(); } });
  req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
});
const send = (res, status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

const jobs = new Map();
function newJob(owner) {
  const j = { id: randomUUID().replace(/-/g, "").slice(0, 16), owner, events: [], subs: new Set(), done: false, ctl: new AbortController() };
  jobs.set(j.id, j); return j;
}
function jobEmit(j, e) {
  const ev = { n: j.events.length, at: Date.now(), ...e };
  j.events.push(ev);
  for (const s of [...j.subs]) s(ev);
  if (e.type === "done" || e.type === "error") {
    j.done = true;
    for (const s of [...j.subs]) s(null);
    setTimeout(() => jobs.delete(j.id), 30 * 60_000);
  }
}
// Streams a job's events after `after`, then follows it until it ends or the connection closes.
function follow(req, res, j, after) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  for (const ev of j.events) if (ev.n > after) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  if (j.done) return res.end();
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  const stop = () => { clearInterval(ping); j.subs.delete(write); if (!res.writableEnded) res.end(); };
  const write = (ev) => (ev === null ? stop() : res.write(`data: ${JSON.stringify(ev)}\n\n`));
  j.subs.add(write);
  res.on("close", stop);
}

function stream(req, res) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  const ctl = new AbortController();
  res.on("close", () => ctl.abort());
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  return {
    signal: ctl.signal,
    emit: (e) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify({ at: Date.now(), ...e })}\n\n`); },
    end: () => { clearInterval(ping); if (!res.writableEnded) res.end(); },
  };
}

const cleanDecisions = (list) => (Array.isArray(list) ? list : []).slice(0, 20).map((d, i) => ({
  id: /^d\d+$/.test(d.id) ? d.id : `d${i + 1}`, branch: String(d.branch ?? "").slice(0, 60), question: String(d.question ?? "").slice(0, 400),
  answer: String(d.answer ?? "").slice(0, 600), story: d.story ? String(d.story).slice(0, 600) : null,
  always: d.always ? String(d.always).slice(0, 300) : null, refusal: d.refusal ? String(d.refusal).slice(0, 60) : null,
  kind: d.kind === "setup" ? "setup" : "rule",
}));
// Only business rules need a story in the model; answers about the app's setup are met by its screens.
const storyIds = (list) => list.filter((d) => d.kind !== "setup").map((d) => d.id);

createServer(async (req, res) => {
  cors(req, res);
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/health") return send(res, 200, { ok: true, building, code: CODE });
  try {
    const user = await whoIs(req);
    if (!user) return send(res, 401, { error: "sign in first" });
    const b = req.method === "POST" ? await body(req) : {};
    const brief = String(b.brief ?? "").slice(0, 1000);
    const lang = ["en", "fr", "es"].includes(b.lang) ? b.lang : "en";

    if (url.pathname === "/api/grill" || url.pathname === "/api/question") {
      if (!within(user.id, "ask", 120)) return send(res, 429, { error: "too_many" });
      // The plan decides how many questions a day (each one is a model call someone pays for).
      const can = await allowedTo(req, "ask", "");
      if (!can.ok) return send(res, 402, { error: can.reason ?? "not_allowed", plan: can.plan });
    }
    if (url.pathname === "/api/grill") {
      const out = await grillStep({ brief, decisions: cleanDecisions(b.decisions), lastAnswer: b.lastAnswer && cleanDecisions([b.lastAnswer])[0], lang });
      return send(res, 200, out);
    }
    if (url.pathname === "/api/question") {
      const out = await questionFromBreak({ brief, decisions: cleanDecisions(b.decisions), rule: String(b.rule ?? "").slice(0, 200), story: String(b.story ?? "").slice(0, 4000), lang });
      return send(res, 200, out);
    }
    // Long work runs as a job that does not depend on the connection: if the page drops (network,
    // a phone locking), the build keeps going and the page reconnects to /api/job to catch up.
    if (url.pathname === "/api/job" && req.method === "GET") {
      const j = jobs.get(url.searchParams.get("id") ?? "");
      if (!j || j.owner !== user.id) return send(res, 404, { error: "no such job (it may have finished more than 30 minutes ago)" });
      return follow(req, res, j, Number(url.searchParams.get("after") ?? -1));
    }
    if (url.pathname === "/api/job/cancel") {
      const j = jobs.get(String(b.id ?? ""));
      if (!j || j.owner !== user.id) return send(res, 404, { error: "no such job" });
      j.ctl.abort(); return send(res, 200, { ok: true });
    }
    if (url.pathname === "/api/build") {
      if (building >= MAX_BUILDS) return send(res, 429, { error: "busy" });
      building++; // taken before the plan check, so builds started together cannot pass the cap
      const project = String(b.project ?? ""), token = tokenOf(req);
      let can;
      try { can = await allowedTo(req, "build", project); } catch { can = { ok: false, reason: "plan_check_failed" }; }
      if (!can.ok) { building--; return send(res, 402, { error: can.reason ?? "not_allowed", plan: can.plan }); }
      const j = newJob(user.id), emit = (e) => jobEmit(j, e);
      emit({ type: "start", job: j.id });
      (async () => {
        let dir;
        const gateRes = {};
        try {
          dir = makeJob(b.files && typeof b.files === "object" ? b.files : {}).dir;
          const t0 = Date.now(), tag = j.id;
          const log = (e) => {
            emit(e);
            if (e.type === "gate") gateRes[e.name] = { ok: e.ok, ms: e.ms, summary: e.summary, detail: e.detail ? String(e.detail).slice(0, 4000) : undefined, tests: e.tests };
            const at = `${((Date.now() - t0) / 1000).toFixed(0)}s`;
            if (e.type === "turn") console.log(`[build ${tag}] ${at} turn ${e.turn} US$${(e.cost ?? 0).toFixed(3)}`);
            if (e.type === "gate") console.log(`[build ${tag}] ${at} ${e.ok ? "PASS" : "FAIL"} ${e.name}: ${e.summary}`);
          };
          if (user.admin && b.model) console.log(`[build ${tag}] model ${b.model}`);
          console.log(`[build ${tag}] start, ${cleanDecisions(b.decisions).length} decisions${b.followUp ? ", follow-up" : ""}`);
          const result = await build({ dir, brief, decisions: cleanDecisions(b.decisions), emit: log, signal: j.ctl.signal, followUp: b.followUp ? String(b.followUp).slice(0, 2000) : undefined, lock: typeof can.lock === "string" ? can.lock : undefined, model: user.admin && MODELS.includes(b.model) ? b.model : undefined });
          console.log(`[build ${tag}] end: ${result.status}, ${result.turns} turns, US$${result.cost.toFixed(3)}, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
          const saved = await saveResult(token, project, "build", { ...result, gates: gateRes });
          emit({ type: "done", ...result, saved });
        } catch (e) {
          const cancelled = j.ctl.signal.aborted;
          const message = cancelled ? "cancelled" : String(e.message ?? e);
          const saved = await saveResult(token, project, "build", { status: cancelled ? "cancelled" : "error", message, gates: gateRes });
          emit(cancelled ? { type: "done", status: "cancelled", saved } : { type: "error", message, saved });
        }
        finally { building--; if (dir) removeJob(dir); }
      })();
      return follow(req, res, j, -1);
    }
    if (url.pathname === "/api/ship" || url.pathname === "/api/destroy") {
      const shipIt = url.pathname === "/api/ship", project = String(b.project ?? ""), token = tokenOf(req);
      if (shipping >= MAX_SHIPS) return send(res, 429, { error: "busy" });
      // The backend checks the caller owns this project and names its stage and stored state.
      const can = await allowedTo(req, shipIt ? "ship" : "destroy", project);
      if (!can.ok) return send(res, 402, { error: can.reason ?? "not_allowed", plan: can.plan });
      if (!/^[a-z][a-z0-9]{2,19}$/.test(can.stage ?? "")) return send(res, 502, { error: "the backend gave no stage for this app" });
      // Without its secret an app would go live with sign-in, mail, uploads and payments off.
      const secret = shipIt ? await appSecret(token, project) : "";
      if (shipIt && !OPEN && !secret) return send(res, 502, { error: "could not fetch this app's secret: nothing was shipped" });
      shipping++;
      const j = newJob(user.id), emit = (e) => jobEmit(j, e);
      emit({ type: "start", job: j.id });
      (async () => {
        const shipGates = {};
        const seen = (e) => { if (e.type === "gate") shipGates[e.name] = { ok: e.ok, ms: e.ms, summary: e.summary }; emit(e); };
        try {
          const out = shipIt
            ? await ship({ project, secret, relay: `${PB}/api/proof/app-mail`, owner: String(user.email ?? "").toLowerCase(), files: b.files ?? {}, decisions: cleanDecisions(b.decisions), brief, title: String(b.title ?? "").slice(0, 80), stage: can.stage, state: can.state ?? {}, assets: b.assets ?? {}, emit: seen })
            : await destroy({ stage: can.stage, state: can.state ?? {}, files: b.files ?? {}, emit });
          const saved = await saveResult(token, project, shipIt ? "ship" : "destroy", shipIt ? { ...out, gates: shipGates } : out);
          const { state: _state, ...slim } = out; // Alchemy's state stays on the server
          emit({ type: "done", ...slim, saved });
        } catch (e) { emit({ type: "error", message: String(e.message ?? e) }); }
        finally { shipping--; }
      })();
      return follow(req, res, j, -1);
    }
    if (url.pathname === "/api/deep") {
      const project = String(b.project ?? ""), token = tokenOf(req);
      if (!within(user.id, "deep", 6)) return send(res, 429, { error: "too_many" });
      const can = await allowedTo(req, "deep", project);
      if (!can.ok) return send(res, 402, { error: can.reason ?? "not_allowed", plan: can.plan });
      const j = newJob(user.id), emit = (e) => jobEmit(j, e);
      emit({ type: "start", job: j.id });
      (async () => {
        try {
          const [r] = await gatesIn(b.files ?? {}, storyIds(cleanDecisions(b.decisions)), ["proof"], { deep: true });
          const out = { ok: !!r.ok, ms: r.ms, timedOut: !!r.timedOut, depth: r.report?.explored?.depth ?? 3, sequences: r.report?.explored?.sequences ?? 0, states: r.report?.explored?.states ?? 0, undone: (r.report?.undone ?? []).slice(0, 5), broken: (r.report?.rules ?? []).filter((x) => x.standing === "broken").map((x) => ({ name: x.name, story: x.story })).slice(0, 5), summary: r.summary };
          const saved = await saveResult(token, project, "deep", out);
          emit({ type: "done", ...out, saved });
        } catch (e) { emit({ type: "error", message: String(e.message ?? e) }); }
      })();
      return follow(req, res, j, -1);
    }
    if (url.pathname === "/api/check") {
      if (!within(user.id, "check", 40)) return send(res, 429, { error: "too_many" });
      // Re-run the fast gates on files the browser holds (used to show live status).
      const ids = storyIds(cleanDecisions(b.decisions));
      return send(res, 200, { gates: await gatesIn(b.files ?? {}, ids, ["pure", "types", "stories"]) });
    }
    return send(res, 404, { error: "no such route" });
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: String(e.message ?? e) });
  }
}).listen(PORT, process.env.PROOFBOX_HOST ?? "127.0.0.1", () => console.log(`proofbox runner on ${process.env.PROOFBOX_HOST ?? "127.0.0.1"}:${PORT} (pb ${OPEN ? "OPEN" : PB})`));

// The deploy broker holds the Cloudflare token; deploy sandboxes reach it with one-time keys.
if (process.env.CLOUDFLARE_API_TOKEN && !process.env.PROOFBOX_SANDBOX_URL) {
  startBroker({ host: process.env.PROOFBOX_BROKER_BIND ?? "127.0.0.1", port: Number(process.env.PROOFBOX_BROKER_PORT ?? 8791), log: (l) => l.startsWith("DENY") && console.log("broker", l) })
    .then((b) => { useBroker(b); console.log(`deploy broker on :${b.port}`); });
}
