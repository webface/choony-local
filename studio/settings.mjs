// Settings and keys. One file, ~/.choony/settings.json (mode 600, folder 700), outside the project
// folder so it is never committed. An environment variable always wins over the file, so a
// server, CI job or container can be set up without the wizard.
//
// KEYS is the one list of every credential Choony can use: what it is for, which part of Choony
// reads it, where it is sent, the least it needs, and where to revoke it. KEYS.md is written from
// it, and the wizard shows the same text. A key is never sent to the browser: the studio only
// reports whether it is set, where from, and its last four characters.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const HOME = process.env.CHOONY_HOME ?? path.join(os.homedir(), ".choony");
const FILE = path.join(HOME, "settings.json");

// ---------- the model providers the wizard offers (all speak the OpenAI chat-completions API) ----------
export const PRESETS = [
  { id: "llamacpp", name: "llama.cpp (this machine)", url: "http://127.0.0.1:8114/v1", key: false, local: true, flavor: "llamacpp", model: "qwen4-35b", note: "Free and private. Start it with ./bin/choony-model." },
  { id: "ollama", name: "Ollama", url: "http://127.0.0.1:11434/v1", key: false, local: true, model: "qwen3-coder:30b", note: "Free and private. Pick a model that is good at tool calls; small ones fail the gates more often." },
  { id: "lmstudio", name: "LM Studio", url: "http://127.0.0.1:1234/v1", key: false, local: true, model: "", note: "Free and private. Turn on the local server in LM Studio first." },
  { id: "vllm", name: "vLLM / LiteLLM / any gateway", url: "http://127.0.0.1:8000/v1", key: "optional", local: true, model: "", note: "Any OpenAI-compatible server on your network." },
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", key: true, flavor: "openrouter", model: "anthropic/claude-sonnet-5.5", keyUrl: "https://openrouter.ai/settings/keys", note: "One key for most hosted models. Choony asks OpenRouter for providers that keep no data." },
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", key: true, flavor: "openai", model: "gpt-5.6", keyUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic", url: "https://api.anthropic.com/v1", key: true, model: "claude-sonnet-5-5", keyUrl: "https://console.anthropic.com/settings/keys", note: "Through Anthropic's OpenAI-compatible endpoint." },
  { id: "gemini", name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", key: true, model: "gemini-3-pro", keyUrl: "https://aistudio.google.com/apikey" },
  { id: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com/v1", key: true, model: "deepseek-chat", keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "groq", name: "Groq", url: "https://api.groq.com/openai/v1", key: true, model: "", keyUrl: "https://console.groq.com/keys" },
  { id: "mistral", name: "Mistral", url: "https://api.mistral.ai/v1", key: true, model: "", keyUrl: "https://console.mistral.ai/api-keys" },
  { id: "together", name: "Together AI", url: "https://api.together.xyz/v1", key: true, model: "", keyUrl: "https://api.together.ai/settings/api-keys" },
  { id: "custom", name: "Custom (OpenAI-compatible)", url: "", key: "optional", model: "" },
];

// ---------- every key ----------
export const KEYS = [
  { id: "model.build.key", group: "model", label: "Builder model API key", env: ["CHOONY_BUILD_KEY", "CHOONY_MODEL_KEY"], optional: true,
    usedBy: "The studio process, for every call to the model that writes the app.", sentTo: "Only the builder model's URL you set.",
    scope: "A key for that one provider. Set a spending limit on it there.", revoke: "The provider's API-keys page.",
    never: "Never given to the sandbox, the built app, or the browser." },
  { id: "model.interview.key", group: "model", label: "Interview model API key", env: ["CHOONY_INTERVIEW_KEY", "CHOONY_MODEL_KEY"], optional: true,
    usedBy: "The studio process, for the interview questions (only when the interview uses a different model).", sentTo: "Only the interview model's URL you set.",
    scope: "A key for that one provider.", revoke: "The provider's API-keys page.", never: "Never given to the sandbox, the built app, or the browser." },
  { id: "images.falKey", group: "images", label: "fal.ai key (logo and hero images)", env: ["FAL_KEY"], optional: true,
    usedBy: "The studio process, once per app, to draw its logo and hero image.", sentTo: "fal.run",
    scope: "A fal key. Each app costs a few cents of images.", revoke: "https://fal.ai/dashboard/keys", never: "Never given to the sandbox or the built app; the images are stored in the app instead." },
  { id: "deploy.apiToken", group: "deploy", label: "Cloudflare API token", env: ["CLOUDFLARE_API_TOKEN"], optional: true,
    usedBy: "The studio's deploy broker on your machine, and the studio when it sets an app's secrets.", sentTo: "api.cloudflare.com",
    scope: "A custom token on one account: Workers Scripts Edit, Workers KV Storage Edit, Workers R2 Storage Edit, Account Settings Read. For your own domains, also Zone Read and Workers Routes Edit; for Cloudflare email, Email Sending Edit. Nothing else.",
    revoke: "https://dash.cloudflare.com/profile/api-tokens",
    never: "The deploy sandbox gets a placeholder and a one-time broker key that only works for that app's own resources (proofbox-*-<stage>) for 15 minutes." },
  { id: "deploy.accountId", group: "deploy", label: "Cloudflare account ID", env: ["CLOUDFLARE_ACCOUNT_ID"], optional: true, plain: true,
    usedBy: "The deploy broker and the deploy sandbox.", sentTo: "api.cloudflare.com", scope: "Not a secret; it says which account to deploy into.", revoke: "-" },
  { id: "domains.apiToken", group: "domains", label: "Cloudflare Registrar token (buy and add domains)", env: ["CLOUDFLARE_REGISTRAR_TOKEN"], optional: true,
    usedBy: "The studio, when you search for, buy or add a domain in Settings → Domains. Empty: the deploy token is used, if it has these permissions.", sentTo: "api.cloudflare.com",
    scope: "A custom token on the same account: Registrar · Edit (search, check, register), Zone · Read (list your domains), Zone · Edit (only to add a domain you own elsewhere). Purchases go on the account's default card.",
    revoke: "https://dash.cloudflare.com/profile/api-tokens",
    never: "Never given to the deploy sandbox, a built app or the browser. Choony never buys without the domain name typed back, a price under your cap, and a fresh availability check." },
  { id: "email.resendKey", group: "email", label: "Resend API key (only if you send email through Resend instead of Cloudflare)", env: ["RESEND_API_KEY"], optional: true,
    usedBy: "Each deployed app that has sign-in or sends emails, as a Cloudflare secret on that app's Worker.", sentTo: "api.resend.com",
    scope: "A Resend key with Sending access only, limited to your sending domain.", revoke: "https://resend.com/api-keys",
    never: "Set on the Worker by the studio after deploy, straight to Cloudflare. Never in the app's code, the sandbox, or the browser." },
  { id: "email.from", group: "email", label: "Sender address", env: ["CHOONY_MAIL_FROM"], optional: true, plain: true,
    usedBy: "Deployed apps, as the From address.", sentTo: "api.resend.com", scope: "An address on a domain you verified in Resend.", revoke: "-" },
  { id: "payments.stripeKey", group: "payments", label: "Stripe secret key (shop and paid actions)", env: ["STRIPE_SECRET_KEY"], optional: true,
    usedBy: "Each deployed app with prices, as a Cloudflare secret on its Worker (checkout and refunds), and the studio once per app (to create its webhook).",
    sentTo: "api.stripe.com",
    scope: "Best: a restricted key (rk_) with Checkout Sessions Write, Refunds Write, Webhook Endpoints Write, Payment Intents Read. Start with a test key (sk_test_ / rk_test_).",
    revoke: "https://dashboard.stripe.com/apikeys",
    never: "Set on the Worker by the studio after deploy, straight to Cloudflare. Never in the app's code, the sandbox, or the browser." },
  { id: "payments.webhookSecret", group: "payments", label: "Stripe webhook signing secret (one per app)", env: [], optional: true, generated: true,
    usedBy: "The deployed app, to check that a 'paid' message really came from Stripe before it runs the paid action.", sentTo: "Nowhere; it is only compared.",
    scope: "Made by Stripe when the studio registers the app's webhook; stored in that app's record and as a Worker secret.", revoke: "Delete the endpoint in Stripe → Developers → Webhooks." },
  { id: "app.secret", group: "apps", label: "App signing secret (one per app)", env: [], generated: true,
    usedBy: "The deployed app, to sign its sign-in links and session cookies.", sentTo: "Nowhere.",
    scope: "Random, 48 bytes, made by the studio per app.", revoke: "Deploy again with a new one (everyone is signed out)." },
];

// ---------- what the wizard stores (plain values and secrets together; secrets are masked on the way out) ----------
const DEFAULTS = {
  model: { sameForBoth: true, build: { preset: "llamacpp", url: "http://127.0.0.1:8114/v1", model: "qwen4-35b", key: "" }, interview: { preset: "llamacpp", url: "http://127.0.0.1:8114/v1", model: "qwen4-35b", key: "" } },
  images: { provider: "off", falKey: "" },
  owner: { email: "" },
  deploy: { provider: "off", accountId: "", apiToken: "" },
  domains: { provider: "off", apiToken: "", maxPrice: 25, autoRenew: false, ready: false, appBase: "" },
  email: { provider: "off", resendKey: "", from: "" },
  payments: { provider: "off", stripeKey: "", currency: "usd", tax: false, shipping: "" },
  done: false,
};
const SECRET_PATHS = KEYS.filter((k) => !k.plain && !k.generated).map((k) => k.id);

const get = (o, p) => p.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
const set = (o, p, v) => { const ks = p.split("."); let x = o; for (const k of ks.slice(0, -1)) x = x[k] ??= {}; x[ks.at(-1)] = v; };
const merge = (a, b) => { for (const [k, v] of Object.entries(b ?? {})) a[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(a[k] && typeof a[k] === "object" ? a[k] : {}, v) : v; return a; };

function readFile() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; }
}
function writeFile(s) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.chmodSync(HOME, 0o700);
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 }); fs.renameSync(tmp, FILE); fs.chmodSync(FILE, 0o600);
}

// Older setups (before the wizard) set the model with these; they still work.
function legacy(s) {
  const L = process.env.PROOFBOX_LOCAL_URL, M = process.env.CHOONY_MODEL;
  if (L || (M && M.startsWith("local/"))) {
    const url = (L ?? "http://127.0.0.1:8114/v1/chat/completions").replace(/\/chat\/completions$/, "");
    let key = process.env.PROOFBOX_LOCAL_KEY ?? "";
    if (process.env.CHOONY_LLM_KEYFILE) try { key = fs.readFileSync(process.env.CHOONY_LLM_KEYFILE.replace(/^~/, os.homedir()), "utf8").trim(); } catch {}
    const ep = { preset: key ? "vllm" : "llamacpp", url, model: (M ?? "local/qwen4-35b").replace(/^local\//, ""), key, flavor: "llamacpp", from: "env" };
    s.model.build = { ...ep }; s.model.interview = { ...ep }; s.model.sameForBoth = true;
    if (key) s._from = { ...(s._from ?? {}), "model.build.key": process.env.CHOONY_LLM_KEYFILE ? "env CHOONY_LLM_KEYFILE" : "env PROOFBOX_LOCAL_KEY", "model.interview.key": "same as builder" };
  }
  const fal = path.join(os.homedir(), ".config/fal/key");
  if (!process.env.FAL_KEY && !s.images.falKey && fs.existsSync(fal)) { s.images.falKey = fs.readFileSync(fal, "utf8").trim(); s.images.provider = "fal"; s._from = { ...(s._from ?? {}), "images.falKey": "file ~/.config/fal/key" }; }
  return s;
}

// The effective settings: defaults, then the file, then the environment.
export function load() {
  const s = legacy(merge(structuredClone(DEFAULTS), readFile()));
  const from = s._from ?? {}; delete s._from;
  for (const k of KEYS) for (const e of k.env ?? []) if (process.env[e]) {
    if (k.id.startsWith("model.") && k.id.endsWith(".key")) { set(s, k.id, process.env[e]); from[k.id] = "env " + e; break; }
    set(s, k.id, process.env[e]); from[k.id] = "env " + e; break;
  }
  const envEp = (pre) => { const url = process.env[`CHOONY_${pre}_URL`] ?? process.env.CHOONY_MODEL_URL, model = process.env[`CHOONY_${pre}_MODEL`] ?? (process.env.CHOONY_MODEL_URL ? process.env.CHOONY_MODEL : undefined); return url ? { url, model } : null; };
  for (const [part, pre] of [["build", "BUILD"], ["interview", "INTERVIEW"]]) { const e = envEp(pre); if (e) { s.model[part] = { ...s.model[part], preset: "custom", ...e }; from[`model.${part}.url`] = "env"; } }
  if (process.env.CHOONY_OWNER) { s.owner.email = process.env.CHOONY_OWNER; from["owner.email"] = "env CHOONY_OWNER"; }
  if (s.images.falKey && s.images.provider === "off" && from["images.falKey"]) s.images.provider = "fal";
  if (s.deploy.apiToken && s.deploy.accountId && s.deploy.provider === "off") s.deploy.provider = "cloudflare";
  if (s.domains.apiToken && s.domains.provider === "off") s.domains.provider = "cloudflare";
  if (s.email.resendKey && s.email.provider === "off") s.email.provider = "resend";
  if (s.payments.stripeKey && s.payments.provider === "off") s.payments.provider = "stripe";
  if (s.model.sameForBoth) s.model.interview = { ...s.model.build };
  Object.defineProperty(s, "from", { value: from, enumerable: false });
  return s;
}

// What the browser may see: every secret replaced by { set, from, last4 }.
export function publicView() {
  const s = load(), out = structuredClone(s);
  for (const p of SECRET_PATHS) { const v = get(s, p); set(out, p, { set: !!v, from: s.from[p] ?? (v ? "settings file" : null), last4: v ? String(v).slice(-4) : "" }); }
  return { settings: out, from: s.from, presets: PRESETS, keys: KEYS, file: FILE };
}

// Apply a change from the wizard. A secret is replaced only when a new value is given; "" keeps
// it, null removes it. Unknown fields are ignored.
export function update(change) {
  const cur = merge(structuredClone(DEFAULTS), readFile());
  const allowed = new Set(["model.sameForBoth", "model.build.preset", "model.build.url", "model.build.model", "model.build.flavor", "model.interview.preset", "model.interview.url", "model.interview.model", "model.interview.flavor",
    "images.provider", "owner.email", "deploy.provider", "deploy.accountId", "domains.provider", "domains.maxPrice", "domains.autoRenew", "domains.ready", "domains.appBase", "email.provider", "email.from", "payments.provider", "payments.currency", "payments.tax", "payments.shipping", "done", ...SECRET_PATHS]);
  const flat = (o, pre = "") => Object.entries(o ?? {}).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, pre + k + ".") : [[pre + k, v]]));
  for (const [p, v] of flat(change)) {
    if (!allowed.has(p)) continue;
    if (SECRET_PATHS.includes(p)) { if (v === null) set(cur, p, ""); else if (typeof v === "string" && v.trim()) set(cur, p, v.trim()); continue; }
    if (p === "domains.maxPrice") { set(cur, p, Number(v)); continue; }
    if (p === "domains.autoRenew" || p === "domains.ready") { set(cur, p, v === true); continue; }
    set(cur, p, typeof v === "string" ? v.trim().slice(0, 500) : v);
  }
  const bad = validate(cur); if (bad) throw new Error(bad);
  writeFile(cur);
  return publicView();
}

function validate(s) {
  for (const part of ["build", "interview"]) { const u = s.model?.[part]?.url; if (u && !/^https?:\/\/[^\s]+$/.test(u)) return `the ${part} model URL must start with http:// or https://`; }
  if (s.owner?.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.owner.email)) return "the owner email does not look like an email";
  if (s.deploy?.accountId && !/^[a-f0-9]{32}$/.test(s.deploy.accountId)) return "a Cloudflare account ID is 32 letters and digits (0-9, a-f)";
  if (s.domains?.maxPrice != null && !(Number.isFinite(s.domains.maxPrice) && s.domains.maxPrice >= 1 && s.domains.maxPrice <= 500)) return "the yearly price cap is a number from 1 to 500";
  if (s.domains?.appBase && !/^(?=.{4,200}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s.domains.appBase)) return "the domain for new apps should look like example.com";
  if (s.domains?.apiToken && !/^[A-Za-z0-9_-]{30,}$/.test(s.domains.apiToken)) return "that does not look like a Cloudflare API token";
  if (s.payments?.stripeKey && !/^(sk|rk)_(test|live)_[A-Za-z0-9]{20,}$/.test(s.payments.stripeKey)) return "that is not a Stripe secret or restricted key (sk_… or rk_…)";
  if (s.email?.provider && !["off", "cloudflare", "resend"].includes(s.email.provider)) return "email is off, cloudflare or resend";
  if (s.email?.resendKey && !/^re_[A-Za-z0-9_]{10,}$/.test(s.email.resendKey)) return "a Resend key starts with re_";
  if (s.email?.from && !/^([^<>]{1,60}<)?[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>?$/.test(s.email.from)) return "the sender should be like: Bookings <hello@yourdomain.com>";
  if (s.payments?.currency && !/^[a-z]{3}$/.test(s.payments.currency)) return "currency is a 3-letter code like usd";
  if (s.payments?.shipping && !/^([A-Z]{2})(\s*,\s*[A-Z]{2})*$/.test(String(s.payments.shipping).toUpperCase())) return "shipping countries are 2-letter codes separated by commas, like US, CA";
  return null;
}

// The model endpoints in the shape model.mjs takes.
export function endpoints(s = load()) {
  const ep = (e) => ({ url: String(e.url ?? "").replace(/\/+$/, "").replace(/\/chat\/completions$/, ""), model: e.model, key: e.key ?? "", flavor: e.flavor ?? PRESETS.find((p) => p.id === e.preset)?.flavor ?? "openai-compatible", preset: e.preset });
  return { build: ep(s.model.build), interview: ep(s.model.sameForBoth ? s.model.build : s.model.interview) };
}

// KEYS.md, written from KEYS so the document and the code cannot drift apart.
export function keysMarkdown() {
  const rows = KEYS.map((k) => `### ${k.label}\n\n- **Setting:** \`${k.id}\`${k.env?.length ? ` · environment: ${k.env.map((e) => "`" + e + "`").join(" or ")}` : ""}${k.generated ? " · made by Choony" : ""}${k.optional ? " · optional" : ""}\n- **Used by:** ${k.usedBy}\n- **Sent to:** ${k.sentTo}\n- **Least it needs:** ${k.scope}\n${k.never ? `- **Where it never goes:** ${k.never}\n` : ""}- **Revoke:** ${k.revoke}\n`);
  return rows.join("\n");
}
