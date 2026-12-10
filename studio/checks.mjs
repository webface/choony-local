// The wizard's "Test" buttons. Each one makes the smallest call that proves the setting works, and
// only when the person presses the button: the studio never calls a provider in the background.
// Answers are plain words for the wizard; a key is never echoed back.
import { requestFor } from "../engine/runner/src/model.mjs";

const T = (ms) => AbortSignal.timeout(ms);
const jsonOf = async (r) => { try { return await r.json(); } catch { return {}; } };

// A model: list its models (when the server offers the list), then one chat call with a tool,
// because building needs tool calls and some models or servers do not support them.
export async function testModel(ep) {
  const out = { ok: false, models: [], tools: false, ms: 0, reply: "" };
  if (!ep?.url) return { ...out, error: "set the URL first" };
  if (!ep.model) out.warn = "no model name set: the server's default will be used";
  try {
    const r = await fetch(ep.url.replace(/\/+$/, "") + "/models", { headers: ep.key ? { authorization: `Bearer ${ep.key}` } : {}, signal: T(8000) });
    if (r.status === 401 || r.status === 403) return { ...out, error: "the server refused the key (" + r.status + ")" };
    if (r.ok) out.models = ((await jsonOf(r)).data ?? []).map((m) => m.id).filter(Boolean).slice(0, 400);
  } catch (e) { if (/ECONNREFUSED|fetch failed/.test(String(e.cause?.code ?? e.message))) return { ...out, error: `nothing answers at ${ep.url}. Is the server running?` }; }
  const tools = [{ type: "function", function: { name: "ping", description: "Answer the check.", parameters: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } } }];
  const { url, headers, body } = requestFor(ep, [{ role: "user", content: "This is a connection check. Call the ping tool with ok set to true." }], { tools, maxTokens: 2000 });
  if (ep.flavor === "llamacpp") body.max_tokens = 2000;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: T(180_000) });
    const j = await jsonOf(r); out.ms = Date.now() - t0;
    if (!r.ok) return { ...out, error: `the model answered ${r.status}: ${String(j?.error?.message ?? JSON.stringify(j?.error ?? j)).slice(0, 240)}` };
    const m = j.choices?.[0]?.message ?? {};
    out.tools = Array.isArray(m.tool_calls) && m.tool_calls.some((c) => c.function?.name === "ping");
    out.reply = String(m.content ?? "").slice(0, 160);
    out.ok = true;
    if (!out.tools) out.warn = "the model answered but did not call the tool. Builds need tool calls: pick a model that supports them.";
    return out;
  } catch (e) { return { ...out, ms: Date.now() - t0, error: e.name === "TimeoutError" ? "no answer within 3 minutes" : String(e.message ?? e) }; }
}

// Cloudflare: the token is live, it reaches this account, the account has a workers.dev
// subdomain (the app's address), and whether R2 is on (needed only by apps with uploads).
export async function testCloudflare({ accountId, apiToken }) {
  if (!accountId || !apiToken) return { ok: false, error: "set the account ID and the token" };
  const H = { authorization: `Bearer ${apiToken}` }, CF = "https://api.cloudflare.com/client/v4";
  const get = async (p) => { const r = await fetch(CF + p, { headers: H, signal: T(10000) }).catch(() => null); return { status: r?.status ?? 0, j: r ? await jsonOf(r) : {} }; };
  let v = await get("/user/tokens/verify");
  if (!v.j.success) v = await get(`/accounts/${accountId}/tokens/verify`); // an account-owned token
  if (!v.j.success) return { ok: false, error: "Cloudflare did not accept the token: " + (v.j.errors?.[0]?.message ?? v.status) };
  const acct = await get(`/accounts/${accountId}`);
  if (!acct.j.success) return { ok: false, error: "the token works but cannot see that account (check the account ID and the token's account)" };
  const sub = await get(`/accounts/${accountId}/workers/subdomain`);
  const r2 = await get(`/accounts/${accountId}/r2/buckets?per_page=1`);
  const out = { ok: true, account: acct.j.result?.name ?? accountId, status: v.j.result?.status, subdomain: sub.j.result?.subdomain ?? null, r2: !!r2.j.success };
  if (!out.subdomain) out.warn = "this account has no workers.dev subdomain yet. Open Workers & Pages in the Cloudflare dashboard once to pick one.";
  if (!out.r2) out.note = "R2 is not on (or the token lacks R2 access). Apps with photo or file uploads need it; others deploy fine.";
  return out;
}

// Resend: a sending-only key cannot list domains (that is the safer key, and fine). A full key
// shows whether the sender's domain is verified.
export async function testResend({ resendKey, from }) {
  if (!resendKey) return { ok: false, error: "set the key" };
  if (!from) return { ok: false, error: "set the sender address" };
  const r = await fetch("https://api.resend.com/domains", { headers: { authorization: `Bearer ${resendKey}` }, signal: T(10000) }).catch(() => null);
  const j = r ? await jsonOf(r) : {};
  if (!r) return { ok: false, error: "could not reach Resend" };
  if (r.status === 401 && /restricted/i.test(JSON.stringify(j))) return { ok: true, note: "a sending-only key: good. Choony cannot see your domains with it, so check in Resend that the sender's domain is verified." };
  if (!r.ok) return { ok: false, error: "Resend did not accept the key: " + (j.message ?? r.status) };
  const domain = String(from).replace(/^.*</, "").replace(/>.*$/, "").split("@")[1]?.toLowerCase();
  const d = (j.data ?? []).find((x) => x.name?.toLowerCase() === domain);
  if (!d) return { ok: false, error: `${domain} is not a domain in this Resend account. Add and verify it in Resend first.` };
  return d.status === "verified" ? { ok: true, note: `${domain} is verified. Tip: a sending-only key is safer than a full-access one.` } : { ok: false, error: `${domain} is in Resend but not verified yet (${d.status}).` };
}

// Stripe: the key works, and whether it is a test key. A restricted key may not read the account,
// so the check reads a list a checkout key can always read.
export async function testStripe({ stripeKey }) {
  if (!stripeKey) return { ok: false, error: "set the key" };
  const r = await fetch("https://api.stripe.com/v1/checkout/sessions?limit=1", { headers: { authorization: `Bearer ${stripeKey}` }, signal: T(10000) }).catch(() => null);
  const j = r ? await jsonOf(r) : {};
  if (!r) return { ok: false, error: "could not reach Stripe" };
  if (!r.ok) return { ok: false, error: "Stripe did not accept the key: " + (j.error?.message ?? r.status) };
  const live = /_live_/.test(stripeKey);
  return { ok: true, mode: live ? "live" : "test", note: live ? "a LIVE key: real cards will be charged." : "a test key: use card 4242 4242 4242 4242 to try a payment." };
}
