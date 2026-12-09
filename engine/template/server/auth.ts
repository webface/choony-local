// Fixed by Proofbox: sign-in for the people who use this app, by emailed link. Nothing is stored:
// the link and the session cookie are both signed with the app's own secret. The email itself is
// sent by Choony (fixed wording, always pointing at this app), never by the app.
export type Person = { email: string; name: string; handle: string };
type Config = { project: string; secret: string; relay: string } | null | undefined;

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64u = (s: string) => btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
export const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DAY = 86400;

export function makeAuth(cfg: Config) {
  if (!cfg?.secret) return null;
  const key = crypto.subtle.importKey("raw", enc.encode(cfg.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = async (data: string) => hex(await crypto.subtle.sign("HMAC", await key, enc.encode(data)));
  // What other people see: the name plus four digits from the email, never the email itself.
  const handleOf = async (email: string, name: string) => {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(email)));
    return `${name} (${String(((h[0] << 8) | h[1]) % 10000).padStart(4, "0")})`;
  };
  const cleanName = (n: unknown) => String(n ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);

  return {
    async start(body: any, lang: string): Promise<{ ok: boolean; error?: string }> {
      const email = String(body?.email ?? "").trim().toLowerCase(), name = cleanName(body?.name);
      if (!EMAIL.test(email) || email.length > 200) return { ok: false, error: "bad_email" };
      if (!name) return { ok: false, error: "bad_name" };
      const exp = Math.floor(Date.now() / 1000) + 1800;
      const raw = JSON.stringify({ project: cfg.project, email, name, exp, lang, token: await mac(`l|${email}|${name}|${exp}`) });
      const r = await fetch(cfg.relay, { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": await mac(raw) }, body: raw }).catch(() => null);
      if (!r) return { ok: false, error: "mail_failed" };
      if (r.status === 429) return { ok: false, error: "too_many" };
      return r.ok ? { ok: true } : { ok: false, error: "mail_failed" };
    },
    // From the emailed link: returns the session cookie to set, or null when the link is bad or old.
    async link(q: URLSearchParams): Promise<string | null> {
      const email = String(q.get("e") ?? "").toLowerCase(), name = cleanName(q.get("n")), exp = Number(q.get("x") ?? 0), t = String(q.get("t") ?? "");
      if (!EMAIL.test(email) || !name || !(exp > Date.now() / 1000)) return null;
      if (!same(t, await mac(`l|${email}|${name}|${exp}`))) return null;
      const payload = b64u(JSON.stringify({ e: email, n: name, x: Math.floor(Date.now() / 1000) + 30 * DAY }));
      return `pf_s=${payload}.${await mac(`s|${payload}`)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * DAY}`;
    },
    async person(cookies: Readonly<Record<string, string>>): Promise<Person | null> {
      const [payload, sig] = String(cookies.pf_s ?? "").split(".");
      if (!payload || !sig || !same(sig, await mac(`s|${payload}`))) return null;
      try {
        const s = JSON.parse(unb64u(payload));
        if (!(s.x > Date.now() / 1000) || !EMAIL.test(s.e)) return null;
        return { email: s.e, name: s.n, handle: await handleOf(s.e, s.n) };
      } catch { return null; }
    },
    signOut: () => "pf_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
  };
}

// Which fields of which command are filled from the signed-in person (marked "me" in ui/app.json).
export function meFieldsOf(ui: any): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (cmd: unknown, fields: any) => {
    if (typeof cmd !== "string" || !fields || typeof fields !== "object") return;
    for (const [f, spec] of Object.entries<any>(fields)) if (spec && spec.me === true) { if (!out.has(cmd)) out.set(cmd, new Set()); out.get(cmd)!.add(f); }
  };
  for (const s of ui?.screens ?? []) for (const sec of s?.sections ?? []) {
    if (sec?.type === "form") add(sec.command, sec.fields);
    for (const a of sec?.actions ?? []) add(a?.command, a?.fields);
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}

// Commands only the person who runs the app may send (marked "owner": true on a form or action).
// Marked anywhere, it is owner-only everywhere.
export function ownerCmdsOf(ui: any): Set<string> {
  const out = new Set<string>();
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) {
    if (sec?.type === "form" && sec.owner === true && typeof sec.command === "string") out.add(sec.command);
    for (const a of sec?.actions ?? []) if (a?.owner === true && typeof a.command === "string") out.add(a.command);
  }
  return out;
}

// Per-command email settings from ui/app.json: "email": "me" (the signed-in person who acted)
// and "notify": "owner" (the person who built the app), with an optional "emailLine".
export function mailOf(ui: any): Map<string, { me: boolean; owner: boolean; line: string }> {
  const out = new Map<string, { me: boolean; owner: boolean; line: string }>();
  const add = (s: any) => {
    if (!s || typeof s.command !== "string" || (!s.email && !s.notify)) return;
    const cur = out.get(s.command) ?? { me: false, owner: false, line: "" };
    out.set(s.command, { me: cur.me || s.email === "me", owner: cur.owner || s.notify === "owner", line: cur.line || String(s.emailLine ?? s.done ?? "").slice(0, 160) });
  };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) { if (sec?.type === "form") add(sec); for (const a of sec?.actions ?? []) add(a); }
  return out;
}

// Sends one email through Proof (fixed wording), signed with the app's secret.
export async function sendMail(cfg: { project: string; secret: string; relay: string } | null | undefined, msg: { to: "me" | "owner"; email?: string; line: string; fields: Record<string, unknown>; lang: string }) {
  if (!cfg?.secret) return;
  const raw = JSON.stringify({ project: cfg.project, at: Math.floor(Date.now() / 1000), ...msg });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(cfg.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map((x) => x.toString(16).padStart(2, "0")).join("");
  await fetch(cfg.relay.replace(/\/app-mail$/, "/app-notify"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).catch(() => null);
}

// Priced actions from ui/app.json: a fixed { "amount": 1500 } or, on a list action, a price read
// from the row being bought { "column": "priceCents" } (with the view, list and how the command's
// fields point at the row, so the server can look the price up itself).
export type Price = { amount: number; currency: string; label: string; from?: { view: string; list: string; column: string; fill: Record<string, string> } };
export function pricesOf(ui: any): Map<string, Price> {
  const out = new Map<string, Price>();
  const add = (s: any, sec?: any) => {
    if (!s || typeof s.command !== "string" || !s.price) return;
    const currency = String(s.price.currency ?? "cad").toLowerCase(), label = String(s.label ?? s.title ?? s.submit ?? s.command).slice(0, 80);
    if (Number(s.price.amount) >= 100) out.set(s.command, { amount: Math.round(Number(s.price.amount)), currency, label });
    else if (typeof s.price.column === "string" && sec?.view && sec?.list && s.fill && Object.keys(s.fill).length) out.set(s.command, { amount: 0, currency, label, from: { view: String(sec.view), list: String(sec.list), column: s.price.column, fill: Object.fromEntries(Object.entries<any>(s.fill).map(([k, v]) => [k, String(v)])) } });
  };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) { if (sec?.type === "form") add(sec); for (const a of sec?.actions ?? []) add(a, sec); }
  return out;
}

// Signed calls between the app and Choony's backend (same secret both ways).
export async function sign(secret: string, raw: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
