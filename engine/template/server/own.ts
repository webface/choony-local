// Fixed by Choony (never written by the model). "Own keys" mode: a deployed app talks straight to
// the owner's own services instead of a hosted relay. Every secret is a Cloudflare secret on this
// Worker, set by the studio after deploy; none is in this code or in rules.json.
//   MAIL_FROM (+ RESEND_API_KEY)         sign-in links and the app's emails: Cloudflare Email Sending
//                                        through the send_email binding, or Resend
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET   checkout, refunds, the "paid" message from Stripe
//   CHOONY_APP_SECRET                    signs sign-in links and session cookies
// The wording of every email is fixed here, and every link points at this app's own address.

export type Secrets = (name: string) => string;

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const L = (lang: string) => (["en", "fr", "es"].includes(lang) ? lang : "en") as "en" | "fr" | "es";

// ---------- email: Cloudflare Email Sending (the Worker's send_email binding) or Resend ----------
type Mailer = (m: { from: { email: string; name: string }; to: string; subject: string; html: string; text: string }) => Promise<boolean>;
let cloudflareMail: Mailer | null = null;
export function useCloudflareMail(m: Mailer | null) { cloudflareMail = m; }
const textOf = (html: string) => html.replace(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g, "$2: $1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
async function resend(sec: Secrets, to: string, subject: string, html: string, title: string): Promise<{ ok: boolean; status: number }> {
  const from = sec("MAIL_FROM");
  const name = (/^\s*"?([^"<]*?)"?\s*</.exec(from)?.[1] || title).replace(/[<>"\r\n]/g, "").slice(0, 60), address = from.replace(/^.*<|>.*$/g, "").trim();
  if (cloudflareMail) {
    if (!address) return { ok: false, status: 503 };
    const ok = await cloudflareMail({ from: { email: address, name }, to, subject: subject.slice(0, 120), html, text: textOf(html) }).catch(() => false);
    return { ok, status: ok ? 200 : 502 };
  }
  const key = sec("RESEND_API_KEY");
  if (!key || !from) return { ok: false, status: 503 };
  // "Bookings <hello@x.com>" keeps its own name; a bare address gets the app's name.
  const sender = /</.test(from) ? from : `${title.replace(/[<>"\r\n]/g, "").slice(0, 60)} <${from}>`;
  const r = await fetch((sec("RESEND_API_BASE") || "https://api.resend.com") + "/emails", {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: sender, to: [to], subject: subject.slice(0, 120), html }),
  }).catch(() => null);
  return { ok: !!r?.ok, status: r?.status ?? 0 };
}

export function sendSignInLink(sec: Secrets, o: { to: string; link: string; title: string; lang: string }) {
  const T = {
    en: { subject: "Sign in to " + o.title, hi: "Tap the button to sign in to " + o.title + ". The link works for 30 minutes.", cta: "Sign in to " + o.title + " →", ignore: "If you didn't ask for this, you can ignore this email." },
    fr: { subject: "Connexion à " + o.title, hi: "Touchez le bouton pour vous connecter à " + o.title + ". Le lien est valable 30 minutes.", cta: "Me connecter à " + o.title + " →", ignore: "Si vous n'avez rien demandé, ignorez ce courriel." },
    es: { subject: "Entrar en " + o.title, hi: "Toca el botón para entrar en " + o.title + ". El enlace sirve durante 30 minutos.", cta: "Entrar en " + o.title + " →", ignore: "Si no lo pediste, puedes ignorar este correo." },
  }[L(o.lang)];
  const html = '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f1a24">'
    + `<p style="font-size:16px;line-height:1.5">${esc(T.hi)}</p>`
    + `<p style="margin:28px 0"><a href="${esc(o.link)}" style="background:#1d6fa5;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;display:inline-block">${esc(T.cta)}</a></p>`
    + `<p style="font-size:13px;color:#5b6b78">${esc(T.ignore)}</p></div>`;
  return resend(sec, o.to, T.subject, html, o.title);
}

// A native app's sign-in: the code to type, not a link (the app cannot take a link's cookie).
export function sendSignInCode(sec: Secrets, o: { to: string; code: string; title: string; lang: string }) {
  const shown = o.code.slice(0, 4) + "-" + o.code.slice(4);
  const T = {
    en: { subject: shown + " is your code for " + o.title, hi: "Type this code in the " + o.title + " app to sign in. It works for 10 minutes.", ignore: "If you didn't ask for this, you can ignore this email." },
    fr: { subject: shown + " est votre code pour " + o.title, hi: "Tapez ce code dans l'app " + o.title + " pour vous connecter. Il est valable 10 minutes.", ignore: "Si vous n'avez rien demandé, ignorez ce courriel." },
    es: { subject: shown + " es tu código para " + o.title, hi: "Escribe este código en la app " + o.title + " para entrar. Sirve durante 10 minutos.", ignore: "Si no lo pediste, puedes ignorar este correo." },
  }[L(o.lang)];
  const html = '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f1a24">'
    + `<p style="font-size:16px;line-height:1.5">${esc(T.hi)}</p>`
    + `<p style="margin:28px 0;font:600 30px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:4px">${esc(shown)}</p>`
    + `<p style="font-size:13px;color:#5b6b78">${esc(T.ignore)}</p></div>`;
  return resend(sec, o.to, T.subject, html, o.title);
}

// body: a message the owner wrote (plain text, up to 2000 characters), shown above the details.
export function sendNotice(sec: Secrets, o: { to: string; line: string; fields: Record<string, unknown>; base: string; title: string; lang: string; body?: string }) {
  const line = String(o.line || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 160);
  const rows = Object.entries(o.fields || {}).slice(0, 12).map(([k, v]) => `<tr><td style="color:#5b6b78;padding:4px 12px 4px 0">${esc(String(k).slice(0, 40))}</td><td style="padding:4px 0">${esc(String(v).slice(0, 200))}</td></tr>`).join("");
  const cta = { en: "Open " + o.title + " →", fr: "Ouvrir " + o.title + " →", es: "Abrir " + o.title + " →" }[L(o.lang)];
  const html = '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f1a24">'
    + `<p style="font-size:17px;font-weight:600;margin:0 0 12px">${esc(line || o.title)}</p>`
    + (o.body ? `<p style="font-size:15px;line-height:1.5;margin:0 0 18px">${esc(String(o.body).slice(0, 2000)).replace(/\r?\n/g, "<br>")}</p>` : "")
    + (rows ? `<table style="font-size:14px;border-collapse:collapse;margin:0 0 20px">${rows}</table>` : "")
    + `<p><a href="${esc(o.base)}" style="background:#1d6fa5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600;display:inline-block">${esc(cta)}</a></p></div>`;
  return resend(sec, o.to, line || o.title, html, o.title);
}

// ---------- Stripe ----------
// Stripe's API takes form encoding with brackets for nested fields.
export function form(o: Record<string, unknown>, pre = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    const key = pre ? `${pre}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (x && typeof x === "object" ? out.push(...form(x as any, `${key}[${i}]`)) : out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(x))}`)));
    else if (typeof v === "object") out.push(...form(v as any, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}
export async function stripe(sec: Secrets, method: "GET" | "POST", path: string, body?: Record<string, unknown>, idem?: string): Promise<any> {
  const key = sec("STRIPE_SECRET_KEY");
  if (!key) throw new Error("payments are not set up");
  const r = await fetch((sec("STRIPE_API_BASE") || "https://api.stripe.com") + path, {
    method, headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded", "stripe-version": "2025-03-31.basil", ...(idem ? { "idempotency-key": idem } : {}) },
    body: body ? form(body).join("&") : null,
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? `stripe ${r.status}`);
  return j;
}

const hmacHex = async (secret: string, data: string) => {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data)))].map((x) => x.toString(16).padStart(2, "0")).join("");
};
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// Stripe-Signature: "t=<unix>,v1=<hex>[,v1=…]". Signed text is "<t>.<raw body>". Ten minutes of tolerance.
export async function stripeEventFrom(sec: Secrets, raw: string, header: string): Promise<any | null> {
  const whsec = sec("STRIPE_WEBHOOK_SECRET");
  if (!whsec) return null;
  const parts: Record<string, string[]> = {};
  for (const kv of header.split(",")) { const i = kv.indexOf("="); if (i > 0) (parts[kv.slice(0, i).trim()] ??= []).push(kv.slice(i + 1).trim()); }
  const t = parts.t?.[0];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 600) return null;
  const want = await hmacHex(whsec, `${t}.${raw}`);
  if (!(parts.v1 ?? []).some((v) => same(v, want))) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
