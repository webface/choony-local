// Domains for your own apps, on your own Cloudflare account: buy a new one through Cloudflare
// Registrar (at cost, on your account's default card), or add one you already own elsewhere and
// point its nameservers at Cloudflare. Either way the domain becomes a zone on your account, and
// any deployed app can then be connected to it (deploy.mjs attachDomain).
//
// Money rules, enforced here and not only on the page:
// - a purchase checks the name live right before registering, and refuses it above your price cap;
// - the request must carry the exact domain name typed back, and an acknowledgement that
//   registrations cannot be refunded;
// - auto-renew is whatever you chose in Settings (off by default).
import { randomBytes } from "node:crypto";

const CF = "https://api.cloudflare.com/client/v4";
export const NAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const TLDS = ["com", "app", "dev", "net", "org", "co", "shop", "store", "io"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The Registrar token, or the deploy token when there is no separate one.
export const tokenOf = (s) => s.domains?.apiToken || s.deploy?.apiToken || "";

async function call(s, method, p, body, token = tokenOf(s)) {
  const r = await fetch(CF + p, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) }).catch((e) => ({ status: 0, json: async () => ({ errors: [{ message: "could not reach Cloudflare: " + e.message }] }) }));
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.status >= 200 && r.status < 300 && j.success !== false, j, err: j.errors?.[0] ? `${j.errors[0].message}${j.errors[0].code ? ` (${j.errors[0].code})` : ""}` : `HTTP ${r.status}` };
}
const acct = (s) => `/accounts/${s.deploy.accountId}`;

function needSetup(s) {
  if (!s.deploy?.accountId) return "set your Cloudflare account ID in Settings → Deploy first";
  if (!tokenOf(s)) return "set a Cloudflare token in Settings → Domains first";
  return null;
}

// One registry answer, in the shape the page shows.
function shape(d, cap) {
  const price = Number(d.pricing?.registration_cost), renewal = Number(d.pricing?.renewal_cost);
  const out = { name: d.name, available: !!d.registrable, price: isFinite(price) ? price : null, renewal: isFinite(renewal) ? renewal : null, currency: String(d.pricing?.currency ?? "USD").toUpperCase(), premium: d.tier && d.tier !== "standard" };
  if (!out.available) out.reason = d.reason === "extension_not_supported_via_api" ? "this ending can't be bought by API yet: buy it on the Cloudflare dashboard" : d.reason ? String(d.reason).replace(/_/g, " ") : "taken";
  else if (out.premium) out.reason = "a premium name";
  else if (cap && ((out.price ?? Infinity) > cap || (out.renewal ?? Infinity) > cap)) out.reason = `over your limit of $${cap} a year`;
  out.buyable = out.available && !out.reason;
  return out;
}

// Search: the exact name if one was typed, the same word on common endings, then the registry's
// own suggestions that still contain the first word typed.
export async function search(s, q) {
  const bad = needSetup(s); if (bad) throw new Error(bad);
  q = String(q ?? "").toLowerCase().trim().slice(0, 63);
  if (!/^[a-z0-9][a-z0-9 .-]{0,62}$/.test(q)) throw new Error("type a name, like cornermarket or cornermarket.com");
  const base = q.replace(/\s+/g, "").replace(/\..*$/, "");
  const exact = q.includes(".") && NAME.test(q.replace(/\s+/g, "")) ? [q.replace(/\s+/g, "")] : [];
  const wanted = [...new Set([...exact, ...TLDS.map((t) => `${base}.${t}`)])].slice(0, 20);
  const [chk, srch] = await Promise.all([
    call(s, "POST", `${acct(s)}/registrar/domain-check`, { domains: wanted }),
    call(s, "GET", `${acct(s)}/registrar/domain-search?q=${encodeURIComponent(q)}&limit=8`),
  ]);
  if (!chk.ok) throw new Error(explain(chk));
  const word = (q.match(/[a-z0-9]+/) ?? [""])[0], seen = new Set(), out = [];
  const suggested = (srch.ok ? srch.j.result?.domains ?? [] : []).filter((d) => !word || String(d.name).split(".")[0].replace(/-/g, "").includes(word));
  for (const d of [...(chk.j.result?.domains ?? []), ...suggested]) { if (!d?.name || seen.has(d.name)) continue; seen.add(d.name); out.push(shape(d, Number(s.domains?.maxPrice) || 0)); }
  return { results: out.slice(0, 14), cap: Number(s.domains?.maxPrice) || 0, autoRenew: !!s.domains?.autoRenew };
}

function explain(r) {
  if (r.status === 401 || r.status === 403) return `Cloudflare refused (${r.err}). The token needs the Registrar permission at Edit on this account.`;
  return "Cloudflare said: " + r.err;
}

// Buy. Live check first, every rule again, then register and wait for it to finish.
export async function register(s, { name, confirm, nonRefundable }) {
  const bad = needSetup(s); if (bad) throw new Error(bad);
  name = String(name ?? "").toLowerCase().trim();
  if (!NAME.test(name)) throw new Error("that is not a domain name");
  if (confirm !== name) throw new Error(`type ${name} to confirm`);
  if (nonRefundable !== true) throw new Error("tick that you understand a registration cannot be refunded");
  if (!s.domains?.ready) throw new Error("finish the two steps on the Cloudflare dashboard first (Settings → Domains), then tick that they're done");
  const own = await call(s, "GET", `${acct(s)}/registrar/registrations/${name}`);
  if (own.ok) return { name, state: "succeeded", already: true };
  const c = await call(s, "POST", `${acct(s)}/registrar/domain-check`, { domains: [name] });
  if (!c.ok) throw new Error(explain(c));
  const d = shape(c.j.result?.domains?.[0] ?? { name }, Number(s.domains?.maxPrice) || 0);
  if (!d.buyable) throw new Error(`${name} can't be bought: ${d.reason ?? "not available"}`);
  const r = await call(s, "POST", `${acct(s)}/registrar/registrations`, { domain_name: name, auto_renew: !!s.domains?.autoRenew });
  if (!r.ok && r.status !== 202) throw new Error(/agreement|contact/i.test(r.err) ? `Cloudflare needs the dashboard steps first: ${r.err}` : explain(r));
  let state = r.j.result?.state ?? "pending";
  for (let i = 0; i < 20 && !["succeeded", "failed", "action_required"].includes(state); i++) {
    await wait(Number(process.env.CHOONY_DOMAIN_POLL_MS ?? 3000));
    state = (await call(s, "GET", `${acct(s)}/registrar/registrations/${name}/registration-status`)).j.result?.state ?? state;
  }
  if (state === "failed") throw new Error(`the registration failed: ${r.j.result?.error ?? "Cloudflare gave no reason"}. Nothing was charged for a failed registration; check the dashboard.`);
  if (state === "action_required") return { name, state, price: d.price, currency: d.currency, note: "Cloudflare needs something from you: open Domains › Registrations on the dashboard." };
  return { name, state: state === "succeeded" ? "succeeded" : "registering", price: d.price, currency: d.currency };
}

export async function status(s, name) {
  const r = await call(s, "GET", `${acct(s)}/registrar/registrations/${name}/registration-status`);
  return { name, state: r.j.result?.state ?? (r.ok ? "unknown" : "not found") };
}

// A domain you already own at another registrar: add it to your account as a zone; Cloudflare
// answers with two nameservers to set at that registrar. Needs Zone Edit on the token.
export async function addExisting(s, name) {
  const bad = needSetup(s); if (bad) throw new Error(bad);
  name = String(name ?? "").toLowerCase().trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  if (!NAME.test(name)) throw new Error("that is not a domain name (for example example.com)");
  let z = await call(s, "POST", "/zones", { account: { id: s.deploy.accountId }, name, type: "full" });
  if (!z.ok && /already exists|1061/i.test(z.err)) z = { ok: true, j: { result: (await call(s, "GET", `/zones?name=${encodeURIComponent(name)}&account.id=${s.deploy.accountId}`)).j.result?.[0] } };
  if (!z.ok) throw new Error(z.status === 403 ? "the token can't add domains: give it Zone · Edit on this account" : /subdomain|registered domain/i.test(z.err) ? "add the main domain (example.com), not a subdomain: you can connect shop.example.com to an app afterwards" : "Cloudflare said: " + z.err);
  const r = z.j.result ?? {};
  return { name: r.name ?? name, status: r.status ?? "pending", nameServers: r.name_servers ?? [], was: r.original_name_servers ?? [] };
}

// Every domain on the account, with what still needs doing.
export async function list(s) {
  const bad = needSetup(s); if (bad) throw new Error(bad);
  const z = await call(s, "GET", `/zones?account.id=${s.deploy.accountId}&per_page=50`);
  if (!z.ok) throw new Error(z.status === 403 ? "the token can't list your domains: give it Zone · Read" : "Cloudflare said: " + z.err);
  return (z.j.result ?? []).map((x) => ({ name: x.name, status: x.status, nameServers: x.status === "active" ? [] : x.name_servers ?? [], registrar: x.meta?.registrar ?? null }));
}

// The Test button: the token works, sees the account, may check names (Registrar) and list zones.
export async function test(s) {
  const bad = needSetup(s); if (bad) return { ok: false, error: bad };
  const t = tokenOf(s);
  let v = await call(s, "GET", "/user/tokens/verify", null, t);
  if (!v.ok) v = await call(s, "GET", `${acct(s)}/tokens/verify`, null, t);
  if (!v.ok) return { ok: false, error: "Cloudflare did not accept the token: " + v.err };
  const probe = `choony-check-${randomBytes(4).toString("hex")}.com`;
  const c = await call(s, "POST", `${acct(s)}/registrar/domain-check`, { domains: [probe] }, t);
  const z = await call(s, "GET", `/zones?account.id=${s.deploy.accountId}&per_page=1`, null, t);
  const out = { ok: c.ok, registrar: c.ok, zones: z.ok, using: s.domains?.apiToken ? "the Registrar token" : "the deploy token" };
  if (!c.ok) out.error = explain(c);
  else out.note = `Checking names works with ${out.using}. A check is free; only Buy charges your card.`;
  if (!z.ok) out.warn = "the token can't list your domains: add Zone · Read (and Zone · Edit to add a domain you own elsewhere).";
  if (!s.domains?.ready) out.warn = (out.warn ? out.warn + " " : "") + "Before the first purchase, do the two dashboard steps below and tick that they're done.";
  return out;
}
