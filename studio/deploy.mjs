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
  if (n.emails && !(s.email.from && (s.email.provider === "cloudflare" || s.email.resendKey))) out.push("This app sends sign-in links or emails: choose Cloudflare email (or add a Resend key) and a sender address (Settings → Email).");
  if (n.payments && !s.payments.stripeKey) out.push("This app takes payments: add a Stripe key (Settings → Payments).");
  return out;
}

let broker = null, brokerFor = "";
async function brokerOf(s) {
  const sig = s.deploy.accountId + ":" + s.deploy.apiToken.slice(-6);
  if (broker && brokerFor === sig) return broker;
  broker?.close();
  // The deploy container reaches the broker at host.docker.internal. On macOS (OrbStack, Docker
  // Desktop) that is this machine's loopback; on Linux it is the docker0 bridge (172.17.0.1 by
  // default), so the broker listens there, never on every interface. CHOONY_BROKER_BIND overrides.
  // (The broker also refuses every call that does not carry a live one-time key.)
  broker = await startBroker({ token: s.deploy.apiToken, account: s.deploy.accountId, host: process.env.CHOONY_BROKER_BIND ?? (process.platform === "linux" ? "172.17.0.1" : "127.0.0.1") });
  brokerFor = sig; return broker;
}

// Choony Local only ever changes its own test Workers (named proofbox-appworker-c<id>-…), even though
// a Cloudflare token can't be limited to some Workers: a live app on the same account is never touched.
export const OWN_WORKER = /^proofbox-appworker-c[0-9a-f]{8}-/;
export async function guardWorker(s, method, p, body) {
  if (method === "GET" || method === "HEAD") return;
  const m = p.match(/\/workers\/scripts\/([^/?]+)/);
  if (m && !OWN_WORKER.test(decodeURIComponent(m[1]))) throw new Error(`refused: ${decodeURIComponent(m[1])} is not a Choony Local app, so Choony Local will not change it`);
  if (/\/workers\/domains(\?|$)/.test(p) && method === "PUT" && !OWN_WORKER.test(String(body?.service ?? ""))) throw new Error(`refused: ${body?.service} is not a Choony Local app`);
  const d = p.match(/\/workers\/domains\/([^/?]+)$/);
  if (d) {
    const r = await fetch(CF + p, { headers: { authorization: `Bearer ${s.deploy.apiToken}` }, signal: AbortSignal.timeout(15000) }).then((x) => x.json()).catch(() => ({}));
    if (r.success && !OWN_WORKER.test(String(r.result?.service ?? ""))) throw new Error(`refused: that address belongs to ${r.result?.service}, not a Choony Local app`);
  }
}
async function cf(s, method, p, body) {
  await guardWorker(s, method, p, body);
  const r = await fetch(CF + p, { method, headers: { authorization: `Bearer ${s.deploy.apiToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  if (r.status === 204) return null; // a delete that worked has no body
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
  mail: n.emails ? { provider: s.email.provider === "cloudflare" ? "cloudflare" : "resend" } : null,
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
  await put("APP_BASE", next.domain ? `https://${next.domain.hostname}` : url);
  if (n.emails) { await put("MAIL_FROM", s.email.from); if (s.email.provider !== "cloudflare") await put("RESEND_API_KEY", s.email.resendKey); }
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
  // An address on the owner's own domain (Settings → Domains → "Domain for new apps"): name.domain.
  let domain = appSecrets(p.id).domain?.hostname ?? null;
  const base = String(s.domains?.appBase ?? "").toLowerCase();
  if (!domain && base) {
    const slug = String(p.ui?.brand?.name ?? p.id).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
    emit({ type: "thinking", what: `giving it an address on ${base}` });
    for (const name of [slug, `${slug}-2`, `${slug}-3`, `${slug}-${p.id.slice(0, 4)}`]) {
      try { domain = (await attachDomain(p, s, `${name}.${base}`)).hostname; break; }
      catch (e) { if (!/already/.test(e.message)) { emit({ type: "log", line: `address on ${base} skipped: ${e.message}` }); break; } }
    }
  }
  emit({ type: "thinking", what: "" });
  return { url, stage, live, domain, at: Date.now(), features: n, mode: n.payments ? (/_live_/.test(s.payments.stripeKey) ? "live" : "test") : null };
}

export async function undeploy(p, s, { emit = () => {} } = {}) {
  const sec = appSecrets(p.id);
  if (!sec.stage) throw new Error("this app is not deployed");
  if (!s.deploy.accountId || !s.deploy.apiToken) throw new Error("the Cloudflare settings are missing");
  if (sec.domain) await detachDomain(p, s).catch(() => {});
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

// ---------- custom domains: a domain already on the owner's Cloudflare account ----------
// Needs two more permissions on the token: Zone Read and Workers Routes Edit. Nothing is bought.
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export async function zones(s) {
  const z = await cf(s, "GET", `/zones?account.id=${s.deploy.accountId}&per_page=50`);
  return (z ?? []).map((x) => ({ id: x.id, name: x.name, status: x.status }));
}
export async function attachDomain(p, s, hostname) {
  const sec = appSecrets(p.id);
  if (!sec.script) throw new Error("deploy the app first");
  hostname = String(hostname ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!HOST.test(hostname)) throw new Error("that is not a domain name (for example shop.example.com)");
  const zone = (await zones(s)).filter((z) => hostname === z.name || hostname.endsWith("." + z.name)).sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone) throw new Error(`${hostname} is not on your Cloudflare account. Add the domain to Cloudflare first (its nameservers must point there).`);
  if (zone.status !== "active") throw new Error(`${zone.name} is on Cloudflare but not active yet (${zone.status}): its nameservers must point to Cloudflare first.`);
  if (sec.domain?.hostname === hostname) return { hostname, live: true, already: true };
  // Never take over an address another Worker already answers on (another app, or a hosted one).
  const taken = (await cf(s, "GET", `/accounts/${s.deploy.accountId}/workers/domains?hostname=${encodeURIComponent(hostname)}`)).filter((x) => x.hostname === hostname && x.service !== sec.script);
  if (taken.length) throw new Error(`${hostname} is already used by another Worker (${taken[0].service}). Pick another name.`);
  if ((await cf(s, "GET", `/zones/${zone.id}/dns_records?name=${encodeURIComponent(hostname)}`)).length) throw new Error(`${hostname} already has DNS records. Pick another name, or remove them in Cloudflare first.`);
  if (sec.domain && sec.domain.hostname !== hostname) await detachDomain(p, s);
  const d = await cf(s, "PUT", `/accounts/${s.deploy.accountId}/workers/domains`, { environment: "production", hostname, service: sec.script, zone_id: zone.id });
  const next = { ...appSecrets(p.id), domain: { hostname, id: d.id, zone: zone.name, at: Date.now() } };
  saveAppSecrets(p.id, next);
  // Emails and Stripe's return pages now use the new address.
  await cf(s, "PUT", `/accounts/${s.deploy.accountId}/workers/scripts/${sec.script}/secrets`, { name: "APP_BASE", text: `https://${hostname}`, type: "secret_text" });
  const live = (await fetch(`https://${hostname}/manifest.json`, { signal: AbortSignal.timeout(8000) }).catch(() => ({ status: 0 }))).status === 200;
  return { hostname, live };
}
export async function detachDomain(p, s) {
  const sec = appSecrets(p.id);
  if (!sec.domain) return { removed: false };
  await cf(s, "DELETE", `/accounts/${s.deploy.accountId}/workers/domains/${sec.domain.id}`).catch((e) => { if (!/not found|10007/i.test(e.message)) throw e; });
  if (sec.script && sec.url) await cf(s, "PUT", `/accounts/${s.deploy.accountId}/workers/scripts/${sec.script}/secrets`, { name: "APP_BASE", text: sec.url, type: "secret_text" }).catch(() => {});
  const { domain, ...rest } = sec; saveAppSecrets(p.id, rest);
  return { removed: true };
}

// ---------- Cloudflare email: turn on Email Sending for the sender's domain ----------
// Cloudflare adds the DNS records it needs (DKIM, return path) to the zone itself.
const senderDomain = (from) => String(from ?? "").replace(/^.*</, "").replace(/>.*$/, "").split("@")[1]?.trim().toLowerCase() ?? "";
async function zoneFor(s, domain) {
  const all = await zones(s);
  return all.filter((z) => domain === z.name || domain.endsWith("." + z.name)).sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}
export async function emailStatus(s) {
  const domain = senderDomain(s.email.from);
  if (!domain) return { ok: false, error: "set the sender address first" };
  const zone = await zoneFor(s, domain).catch((e) => { throw new Error(/10000|Authentication/i.test(e.message) ? "the Cloudflare token can't read your domains: give it Zone · Read" : e.message); });
  if (!zone) return { ok: false, domain, error: `${domain} is not on your Cloudflare account. Use a sender on a domain you have there (Settings → Domains).` };
  const list = await cf(s, "GET", `/zones/${zone.id}/email/sending/subdomains`).catch((e) => ({ error: e.message }));
  if (list?.error) return { ok: false, domain, error: /10000|Authentication|403/i.test(list.error) ? "the Cloudflare token can't manage email: give it Email Sending · Edit on this zone" : list.error };
  const sub = (list ?? []).find((x) => x.name === domain);
  return { ok: !!sub?.enabled, domain, zone: zone.name, enabled: !!sub?.enabled, exists: !!sub, note: sub?.enabled ? `${domain} can send through Cloudflare. Your account needs the Workers Paid plan to send to anyone.` : sub ? `${domain} is set up and waiting for Cloudflare to finish (DNS can take a few minutes).` : `${domain} is not set up for Cloudflare email yet: press "Turn on email for ${domain}".` };
}
export async function enableEmail(s) {
  const st = await emailStatus(s);
  if (st.enabled || st.exists || !st.domain || /token|not on your/.test(st.error ?? "")) return st;
  const zone = await zoneFor(s, st.domain);
  await cf(s, "POST", `/zones/${zone.id}/email/sending/subdomains`, { name: st.domain });
  return emailStatus(s);
}
