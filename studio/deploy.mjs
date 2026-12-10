// Deploy a built app to the owner's own Cloudflare account, on the owner's own keys.
//
// 1. Every gate runs again on the app's files inside a fresh sandbox (a green from earlier never
//    counts), and Alchemy deploys from there. That sandbox never holds a real key: it gets a
//    placeholder token and a one-time key for the deploy broker, which runs here on the host,
//    holds the real Cloudflare token, and only forwards calls that touch this app's own
//    resources (proofbox-<kind>-<stage>) for 15 minutes.
// 2. The studio then sets the app's secrets on its Worker straight through the Cloudflare API
//    (the app signing secret, the Resend key, the Stripe key), and registers the app's Stripe
//    webhook. Cloudflare keeps secrets set this way across later deploys.
//
// Per-app secrets live in ~/.choony/apps/<id>.json (mode 600), never in the project file the
// studio serves to the browser.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { HOME } from "./settings.mjs";

const E = (f) => import(new URL(`../engine/runner/src/${f}`, import.meta.url).pathname);
const { startBroker } = await E("broker.mjs");
const { inSandbox } = await E("sandboxed.mjs");

const STAGE = /^[a-z][a-z0-9]{2,19}$/;
const CF = "https://api.cloudflare.com/client/v4";
const appFile = (id) => path.join(HOME, "apps", id + ".json");
export function appSecrets(id) { try { return JSON.parse(fs.readFileSync(appFile(id), "utf8")); } catch { return {}; } }
function saveAppSecrets(id, v) {
  fs.mkdirSync(path.join(HOME, "apps"), { recursive: true, mode: 0o700 });
  fs.writeFileSync(appFile(id) + ".tmp", JSON.stringify(v, null, 1), { mode: 0o600 }); fs.renameSync(appFile(id) + ".tmp", appFile(id));
}

// What an app needs from the settings, read from its screens.
export function needsOf(p) {
  const ui = JSON.stringify(p.ui ?? {});
  return { signIn: p.ui?.signIn === true, emails: /"mail"\s*:/.test(ui) || p.ui?.signIn === true, payments: /"price"\s*:\s*\{/.test(ui), uploads: /"file"\s*:\s*true/.test(ui), roles: (p.ui?.roles ?? []).length > 0 };
}

// What stops this app deploying with these settings, in plain words (empty when ready).
export function blockers(p, s) {
  const n = needsOf(p), out = [];
  if (p.status !== "green" || !p.files) out.push("Build the app until every gate passes.");
  if (!s.deploy.accountId || !s.deploy.apiToken) out.push("Add your Cloudflare account ID and API token (Settings → Deploy).");
  if ((n.signIn || n.roles) && !s.owner.email) out.push("Add your own email (Settings → Your apps): it is how the app knows you are the owner.");
  if (n.emails && !(s.email.resendKey && s.email.from)) out.push("This app sends sign-in links or emails: add a Resend key and sender address (Settings → Email).");
  if (n.payments && !s.payments.stripeKey) out.push("This app takes payments: add a Stripe key (Settings → Payments).");
  return out;
}

let broker = null, brokerFor = "";
async function brokerOf(s) {
  const sig = s.deploy.accountId + ":" + s.deploy.apiToken.slice(-6);
  if (broker && brokerFor === sig) return broker;
  broker?.close();
  // On Linux, Docker reaches the host on the docker0 address: set CHOONY_BROKER_BIND=0.0.0.0 there
  // (the broker refuses every call that does not carry a live one-time key).
  broker = await startBroker({ token: s.deploy.apiToken, account: s.deploy.accountId, host: process.env.CHOONY_BROKER_BIND ?? "127.0.0.1" });
  brokerFor = sig; return broker;
}

async function cf(s, method, p, body) {
  const r = await fetch(CF + p, { method, headers: { authorization: `Bearer ${s.deploy.apiToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!j.success) throw new Error(`Cloudflare ${method} ${p.replace(s.deploy.accountId, "{account}")}: ${j.errors?.[0]?.message ?? r.status}`);
  return j.result;
}
async function stripeApi(key, method, p, form) {
  const body = form ? new URLSearchParams(Object.entries(form).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x, i) => [`${k}[${i}]`, x]) : [[k, String(v)]]))).toString() : undefined;
  const r = await fetch("https://api.stripe.com" + p, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Stripe: ${j.error?.message ?? r.status}`);
  return j;
}

const rulesOf = (p, s, n) => ({
  title: p.ui?.brand?.name ?? "App", brief: p.brief,
  rules: p.decisions.map((d) => ({ id: d.id, branch: d.branch, story: d.story, always: d.always, refusal: d.refusal })),
  auth: { mode: "own", project: p.id, owner: (s.owner.email ?? "").toLowerCase() },
  files: n.uploads ? { mode: "r2" } : null,
  payments: n.payments ? { tax: !!s.payments.tax, shipping: String(s.payments.shipping ?? "").toUpperCase().split(/\s*,\s*/).filter((c) => /^[A-Z]{2}$/.test(c)) } : null,
});

export async function deploy(p, s, { stage, emit = () => {} } = {}) {
  const bad = blockers(p, s); if (bad.length) throw new Error(bad.join(" "));
  const sec = appSecrets(p.id);
  stage = String(stage || sec.stage || "c" + p.id).toLowerCase();
  if (!STAGE.test(stage)) throw new Error("the name must be 3-20 lowercase letters and digits, starting with a letter");
  if (sec.stage && sec.stage !== stage) throw new Error(`this app is deployed as "${sec.stage}". Take it down first to use another name.`);
  const n = needsOf(p), b = await brokerOf(s);
  emit({ type: "thinking", what: "deploying: every gate runs again first, then Alchemy creates the app on your Cloudflare account" });
  const key = b.grant(stage);
  let r;
  try {
    r = await inSandbox({ op: "deploy", files: p.files, ids: p.decisions.filter((d) => d.kind !== "setup").map((d) => d.id), rules: rulesOf(p, s, n), stage, state: sec.state, assets: p.assets ?? {},
      broker: { url: `http://host.docker.internal:${b.port}`, key, account: s.deploy.accountId } }, { network: true });
  } finally { b.revoke(key); }
  for (const g of r.results ?? []) emit({ type: "gate", name: g.name, ok: g.ok, ms: g.ms, summary: g.summary });
  if (r.error && !r.results) throw new Error(r.error);
  if (!(r.results ?? []).every((g) => g.ok)) throw new Error("a gate failed: nothing was deployed");
  for (const line of r.log ?? []) emit({ type: "log", line });
  // Keep Alchemy's state even after a failed deploy: it is how the next try finds what was made.
  saveAppSecrets(p.id, { ...sec, stage, state: r.state ?? sec.state });
  if (!r.shipped) throw new Error("the deploy did not finish: " + (r.error ?? "see the log"));

  // Secrets, straight from here to the Worker.
  const url = r.url.replace(/\/$/, ""), script = new URL(url).hostname.split(".")[0];
  const next = { ...appSecrets(p.id), stage, url, script };
  next.appSecret ??= randomBytes(48).toString("base64url");
  const put = (name, text) => cf(s, "PUT", `/accounts/${s.deploy.accountId}/workers/scripts/${script}/secrets`, { name, text, type: "secret_text" });
  emit({ type: "thinking", what: "setting the app's secrets on its Worker" });
  await put("CHOONY_APP_SECRET", next.appSecret);
  await put("APP_BASE", url);
  if (n.emails) { await put("RESEND_API_KEY", s.email.resendKey); await put("MAIL_FROM", s.email.from); }
  if (n.payments) {
    await put("STRIPE_SECRET_KEY", s.payments.stripeKey);
    const hook = `${url}/api/stripe/webhook`;
    if (next.webhookId && next.webhookFor === s.payments.stripeKey.slice(-6)) {
      if (next.webhookUrl !== hook) await stripeApi(s.payments.stripeKey, "POST", `/v1/webhook_endpoints/${next.webhookId}`, { url: hook });
    } else {
      emit({ type: "thinking", what: "registering the app's Stripe webhook" });
      const w = await stripeApi(s.payments.stripeKey, "POST", "/v1/webhook_endpoints", { url: hook, "enabled_events": ["checkout.session.completed"], description: `Choony app ${p.ui?.brand?.name ?? p.id}`, "metadata[choony_app]": p.id });
      Object.assign(next, { webhookId: w.id, whsec: w.secret, webhookFor: s.payments.stripeKey.slice(-6) });
    }
    next.webhookUrl = hook;
    await put("STRIPE_WEBHOOK_SECRET", next.whsec);
  }
  saveAppSecrets(p.id, next);

  emit({ type: "thinking", what: "waiting for the app to answer" });
  let live = false;
  for (let ok = 0, i = 0; i < 40 && ok < 3; i++) {
    const st = (await fetch(`${url}/manifest.json`, { signal: AbortSignal.timeout(8000) }).catch(() => ({ status: 0 }))).status;
    ok = st === 200 ? ok + 1 : 0; live = ok >= 3;
    if (!live) await new Promise((res) => setTimeout(res, 1500));
  }
  emit({ type: "thinking", what: "" });
  return { url, stage, live, at: Date.now(), features: n, mode: n.payments ? (/_live_/.test(s.payments.stripeKey) ? "live" : "test") : null };
}

export async function undeploy(p, s, { emit = () => {} } = {}) {
  const sec = appSecrets(p.id);
  if (!sec.stage) throw new Error("this app is not deployed");
  if (!s.deploy.accountId || !s.deploy.apiToken) throw new Error("the Cloudflare settings are missing");
  emit({ type: "thinking", what: "taking the app down (Alchemy destroys what it made)" });
  const b = await brokerOf(s), key = b.grant(sec.stage);
  let r;
  try { r = await inSandbox({ op: "destroy", stage: sec.stage, state: sec.state, files: p.files, rules: rulesOf(p, s, needsOf(p)), broker: { url: `http://host.docker.internal:${b.port}`, key, account: s.deploy.accountId } }, { network: true }); }
  finally { b.revoke(key); }
  for (const line of r.log ?? []) emit({ type: "log", line });
  if (!r.destroyed) throw new Error("Alchemy could not take it down: " + (r.error ?? (r.log ?? []).join(" | ")));
  if (sec.webhookId && s.payments.stripeKey) await stripeApi(s.payments.stripeKey, "DELETE", `/v1/webhook_endpoints/${sec.webhookId}`).catch(() => {});
  saveAppSecrets(p.id, {});
  emit({ type: "thinking", what: "" });
  return { destroyed: true };
}
