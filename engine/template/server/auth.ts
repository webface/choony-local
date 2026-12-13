// Fixed by Proofbox: sign-in for the people who use this app, by emailed link. Nothing is stored:
// the link and the session cookie are both signed with the app's own secret. The email itself is
// sent by Choony (fixed wording, always pointing at this app), never by the app.
// twoStep: the session passed the second step (an authenticator code) as well as the email.
export type Person = { email: string; name: string; handle: string; twoStep?: boolean };
// relay: the hosted service that sends the email. sendLink: own-keys mode, where the app sends it
// itself (server/own.ts). secret may be read at request time (a Worker secret), hence a function.
type Config = { project: string; secret: string | (() => string); relay?: string; sendLink?: (o: { email: string; name: string; exp: number; token: string; lang: string }) => Promise<{ ok: boolean; status: number }>;
  sendCode?: (o: { email: string; name: string; code: string; lang: string }) => Promise<{ ok: boolean; status: number }> } | null | undefined;
// Native apps (iPhone, Mac) cannot receive the link's cookie, so they sign in with a code sent by
// email instead. The code is an HMAC of the person and a ten-minute window: nothing is stored. It is
// accepted in its own window and the one after, so it lives 10 to 20 minutes. Eight characters from an
// alphabet without look-alikes (32^8, about 10^12) because hosted apps have no store to count guesses in.
const CODE_WINDOW = 600, CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64u = (s: string) => btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
export const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DAY = 86400;

export function makeAuth(cfg: Config) {
  if (!cfg?.secret) return null;
  let key: Promise<CryptoKey> | null = null;
  const keyOf = () => (key ??= (() => { const s = typeof cfg.secret === "function" ? cfg.secret() : cfg.secret; if (!s) throw new Error("this app has no signing secret yet"); return crypto.subtle.importKey("raw", enc.encode(s), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); })());
  const mac = async (data: string) => hex(await crypto.subtle.sign("HMAC", await keyOf(), enc.encode(data)));
  // What other people see: the name plus four digits from the email, never the email itself.
  const handleOf = async (email: string, name: string) => {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(email)));
    return `${name} (${String(((h[0] << 8) | h[1]) % 10000).padStart(4, "0")})`;
  };
  const cleanName = (n: unknown) => String(n ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
  // The session is the same signed value whether it travels as the pf_s cookie (web) or a bearer token (native).
  const session = async (email: string, name: string, twoStep = false) => {
    const payload = b64u(JSON.stringify({ e: email, n: name, x: Math.floor(Date.now() / 1000) + 30 * DAY, ...(twoStep ? { t: 1 } : {}) }));
    return `${payload}.${await mac(`s|${payload}`)}`;
  };
  const codeFor = async (email: string, name: string, slot: number) => {
    const h = await mac(`c|${email}|${name}|${slot}`);
    let out = ""; for (let i = 0; i < 8; i++) out += CODE_ABC[parseInt(h.slice(i * 2, i * 2 + 2), 16) % 32];
    return out;
  };

  return {
    // Native sign-in, step one: email a code. The relay or own mailer sends it; the code never comes back here.
    async startCode(body: any, lang: string): Promise<{ ok: boolean; error?: string }> {
      const email = String(body?.email ?? "").trim().toLowerCase(), name = cleanName(body?.name);
      if (!EMAIL.test(email) || email.length > 200) return { ok: false, error: "bad_email" };
      if (!name) return { ok: false, error: "bad_name" };
      const slot = Math.floor(Date.now() / 1000 / CODE_WINDOW), code = await codeFor(email, name, slot);
      if (cfg.sendCode) { const s = await cfg.sendCode({ email, name, code, lang }); return s.ok ? { ok: true } : { ok: false, error: s.status === 429 ? "too_many" : "mail_failed" }; }
      if (!cfg.relay) return { ok: false, error: "mail_failed" };
      const exp = (slot + 2) * CODE_WINDOW, token = await mac(`l|${email}|${name}|${exp}`);
      const raw = JSON.stringify({ project: cfg.project, email, name, exp, lang, token, kind: "code", code });
      const r = await fetch(cfg.relay, { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": await mac(raw) }, body: raw }).catch(() => null);
      if (!r) return { ok: false, error: "mail_failed" };
      if (r.status === 429) return { ok: false, error: "too_many" };
      return r.ok ? { ok: true } : { ok: false, error: "mail_failed" };
    },
    // Native sign-in, step two: the code for this person in this window or the last one gives a session token.
    async verifyCode(body: any): Promise<string | null> {
      const email = String(body?.email ?? "").trim().toLowerCase(), name = cleanName(body?.name), code = String(body?.code ?? "").replace(/[\s-]+/g, "").toUpperCase();
      if (!EMAIL.test(email) || !name || !/^[A-Z2-9]{8}$/.test(code)) return null;
      const slot = Math.floor(Date.now() / 1000 / CODE_WINDOW);
      for (const s of [slot, slot - 1]) if (same(code, await codeFor(email, name, s))) return session(email, name);
      return null;
    },
    async start(body: any, lang: string): Promise<{ ok: boolean; error?: string }> {
      const email = String(body?.email ?? "").trim().toLowerCase(), name = cleanName(body?.name);
      if (!EMAIL.test(email) || email.length > 200) return { ok: false, error: "bad_email" };
      if (!name) return { ok: false, error: "bad_name" };
      const exp = Math.floor(Date.now() / 1000) + 1800;
      const token = await mac(`l|${email}|${name}|${exp}`);
      if (cfg.sendLink) { const s = await cfg.sendLink({ email, name, exp, token, lang }); return s.ok ? { ok: true } : { ok: false, error: s.status === 429 ? "too_many" : "mail_failed" }; }
      if (!cfg.relay) return { ok: false, error: "mail_failed" };
      const raw = JSON.stringify({ project: cfg.project, email, name, exp, lang, token });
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
      return `pf_s=${await session(email, name)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * DAY}`;
    },
    async person(cookies: Readonly<Record<string, string>>): Promise<Person | null> {
      const [payload, sig] = String(cookies.pf_s ?? "").split(".");
      if (!payload || !sig || !same(sig, await mac(`s|${payload}`))) return null;
      try {
        const s = JSON.parse(unb64u(payload));
        if (!(s.x > Date.now() / 1000) || !EMAIL.test(s.e)) return null;
        return { email: s.e, name: s.n, handle: await handleOf(s.e, s.n), ...(s.t ? { twoStep: true } : {}) };
      } catch { return null; }
    },
    // A session for someone whose identity was checked some other way (Sign in with Apple, a second step).
    issue: (email: string, name: string, twoStep = false) => session(email.trim().toLowerCase(), cleanName(name) || email.split("@")[0]!.slice(0, 40), twoStep),
    cookieFor: (token: string) => `pf_s=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * DAY}`,
    // The app's own signature, for one-time values (sign-in nonces).
    mac,
    // The phone app opens the web page signed in: its session buys a link that is good for one minute
    // (the browser it opens cannot take the app's token), and the page turns it into the session cookie.
    async handoff(cookies: Readonly<Record<string, string>>): Promise<string | null> {
      const p = await this.person(cookies);
      if (!p) return null;
      const payload = b64u(JSON.stringify({ e: p.email, n: p.name, x: Math.floor(Date.now() / 1000) + 60, ...(p.twoStep ? { t: 1 } : {}) }));
      return `${payload}.${await mac(`h|${payload}`)}`;
    },
    async enter(h: string): Promise<string | null> {
      const [payload, sig] = String(h ?? "").split(".");
      if (!payload || !sig || !same(sig, await mac(`h|${payload}`))) return null;
      try {
        const s = JSON.parse(unb64u(payload));
        if (!(s.x > Date.now() / 1000) || !EMAIL.test(s.e)) return null;
        return `pf_s=${await session(s.e, cleanName(s.n), s.t === 1)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * DAY}`;
      } catch { return null; }
    },
    signOut: () => "pf_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
  };
}

// The session a request carries: a native app's `Authorization: Bearer <session>` stands in for the
// pf_s cookie (the same signed value), so every check that reads the cookie reads either.
export function sessionCookies(cookies: Readonly<Record<string, string>>, authorization: unknown): Readonly<Record<string, string>> {
  const m = /^Bearer\s+([A-Za-z0-9_-]+\.[a-f0-9]{64})$/.exec(String(authorization ?? ""));
  return m ? { ...cookies, pf_s: m[1]! } : cookies;
}

// Which fields of which command are filled from the signed-in person (marked "me" in ui/app.json).
// Fields marked "normalize": true are trimmed, have their inner spaces collapsed and are lowercased by
// the server before the command reaches the model, so "Salad " and "salad" are the same value. The
// model then compares plain values, which the prover can read (it cannot read string methods).
export function normFieldsOf(ui: any): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (cmd: unknown, fields: any) => {
    if (typeof cmd !== "string" || !fields || typeof fields !== "object") return;
    for (const [f, spec] of Object.entries<any>(fields)) if (spec && spec.normalize === true) { if (!out.has(cmd)) out.set(cmd, new Set()); out.get(cmd)!.add(f); }
  };
  for (const s of ui?.screens ?? []) for (const sec of s?.sections ?? []) {
    if (sec?.type === "form") add(sec.command, sec.fields);
    for (const a of sec?.actions ?? []) add(a?.command, a?.fields);
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}
export function normalized(body: any, fields: string[] | undefined): any {
  if (!fields?.length || !body || typeof body !== "object") return body;
  const out = { ...body };
  for (const f of fields) if (typeof out[f] === "string") out[f] = out[f].trim().replace(/\s+/g, " ").toLowerCase();
  return out;
}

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
  // A command offered only inside owner-only sections is the owner's too: hiding the button is not
  // enough, the server must refuse it (escrow "RefundBuyer" and tool rental "RecordReturn" were open).
  const uses = new Map<string, boolean[]>();
  const use = (c: unknown, owned: boolean) => { if (typeof c === "string") uses.set(c, [...(uses.get(c) ?? []), owned]); };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) {
    if (sec?.type === "form" && sec.owner === true && typeof sec.command === "string") out.add(sec.command);
    if (sec?.type === "form") use(sec.command, sec.owner === true);
    for (const a of sec?.actions ?? []) { if (a?.owner === true && typeof a.command === "string") out.add(a.command); use(a?.command, a?.owner === true || (sec.owner === true && !roleList(a?.role).length)); }
  }
  for (const [c, owned] of uses) if (owned.length && owned.every(Boolean)) out.add(c);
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
export async function sendMail(cfg: { project: string; secret: string | (() => string); relay?: string } | null | undefined, msg: { to: "me" | "owner"; email?: string; line: string; fields: Record<string, unknown>; lang: string }) {
  if (!cfg?.secret || typeof cfg.secret !== "string" || !cfg.relay) return;
  const raw = JSON.stringify({ project: cfg.project, at: Math.floor(Date.now() / 1000), ...msg });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(cfg.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map((x) => x.toString(16).padStart(2, "0")).join("");
  await fetch(cfg.relay.replace(/\/app-mail$/, "/app-notify"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).catch(() => null);
}

// Priced actions from ui/app.json: a fixed { "amount": 1500 } or, on a list action, a price read
// from the row being bought { "column": "priceCents" } (with the view, list and how the command's
// fields point at the row, so the server can look the price up itself).
export type Per = { days?: [string, string]; times?: string };
// every: a membership, charged each month or year until it is cancelled; "ends" runs when it stops, "renews" at each renewal.
export type Price = { amount: number; currency: string; label: string; per?: Per | undefined; cart?: boolean; every?: "month" | "year" | undefined; ends?: string | undefined; renews?: string | undefined; from?: { view: string; list: string; column: string; fill: Record<string, string>; lookup?: boolean } };
// How many units a request buys: whole days between two of its date fields (1 to 366), or a count field (1 to 100).
// Read from the same fields the command records, so the person cannot pay for fewer than they get.
export function unitsOf(per: Per | undefined, input: any): number {
  if (!per) return 1;
  if (per.days) { const a = Number(input?.[per.days[0]]), b = Number(input?.[per.days[1]]); const n = Math.floor((b - a) / 86400000); return Number.isFinite(n) && n >= 1 && n <= 366 ? n : 0; }
  if (per.times) { const n = Number(input?.[per.times]); return Number.isInteger(n) && n >= 1 && n <= 100 ? n : 0; }
  return 1;
}
// Priced actions that sell something used inside the app (credits, content, features): marked
// "iap": "<product id>" on the price. In the native iPhone and Mac app they are bought through Apple's
// in-app purchase (App Store guideline 3.1.1); on the web they stay on Stripe.
export function iapOf(ui: any): Map<string, string> {
  const out = new Map<string, string>();
  const add = (s: any) => { const id = s?.price?.iap; if (typeof s?.command === "string" && typeof id === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(id)) out.set(s.command, id); };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) { if (sec?.type === "form") add(sec); for (const a of sec?.actions ?? []) add(a); }
  return out;
}
// The bundle id the native export gives the app (engine/exact/translate.mjs), unless the screen spec names its own.
export function bundleIdsOf(ui: any): string[] {
  if (Array.isArray(ui?.iapBundleIds) && ui.iapBundleIds.length) return ui.iapBundleIds.map(String);
  const slug = String(ui?.brand?.name || "app").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
  return [`app.choony.${slug.replace(/-/g, "")}`];
}

export function pricesOf(ui: any): Map<string, Price> {
  const out = new Map<string, Price>();
  const add = (s: any, sec?: any) => {
    if (!s || typeof s.command !== "string" || !s.price) return;
    const currency = String(s.price.currency ?? "cad").toLowerCase(), label = String(s.label ?? s.title ?? s.submit ?? s.command).slice(0, 80);
    const per: Per | undefined = Array.isArray(s.price.perDay) && s.price.perDay.length === 2 ? { days: [String(s.price.perDay[0]), String(s.price.perDay[1])] } : typeof s.price.times === "string" ? { times: s.price.times } : undefined;
    // A price read from another list, matched on the request's own fields (and the signed-in person),
    // with "amount" when no row matches: a sibling or member price, a tier the person has reached.
    const lk = s.price.lookup;
    if (Number(s.price.amount) >= 100 && lk && typeof lk.view === "string" && typeof lk.list === "string" && typeof lk.column === "string" && lk.match && Object.keys(lk.match).length) {
      out.set(s.command, { amount: Math.round(Number(s.price.amount)), currency, label, per, ...(s.cart === true ? { cart: true } : {}), from: { view: lk.view, list: lk.list, column: lk.column, fill: Object.fromEntries(Object.entries<any>(lk.match).map(([k, v]) => [k, String(v)])), lookup: true } });
      return;
    }
    const every = s.price.every === "month" || s.price.every === "year" ? s.price.every : undefined;
    const cmdName = (x: unknown) => (typeof x === "string" && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(x) ? x : undefined);
    if (every && Number(s.price.amount) >= 100) { out.set(s.command, { amount: Math.round(Number(s.price.amount)), currency, label, every, ...(cmdName(s.price.ends) ? { ends: cmdName(s.price.ends) } : {}), ...(cmdName(s.price.renews) ? { renews: cmdName(s.price.renews) } : {}) }); return; }
    if (Number(s.price.amount) >= 100) out.set(s.command, { amount: Math.round(Number(s.price.amount)), currency, label, per, ...(s.cart === true ? { cart: true } : {}) });
    else if (typeof s.price.column === "string" && sec?.view && sec?.list && s.fill && Object.keys(s.fill).length) out.set(s.command, { amount: 0, currency, label, per, from: { view: String(sec.view), list: String(sec.list), column: s.price.column, fill: Object.fromEntries(Object.entries<any>(s.fill).map(([k, v]) => [k, String(v)])) } , ...(s.cart === true ? { cart: true } : {}) });
  };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) { if (sec?.type === "form") add(sec); for (const a of sec?.actions ?? []) add(a, sec); }
  return out;
}

// Signed calls between the app and Choony's backend (same secret both ways).
export async function sign(secret: string, raw: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Who may read each directory view. A view stays public if any section shows it to everyone.
// "owner": true on every section that shows it -> only the owner; "private": true or "mine" on every one -> signed-in
// people only; "mine": "<column>" on every list of it -> each person gets only the rows that name them.
// ---------- Roles ("roles": ["Manager", ...] in ui/app.json; the owner assigns them to people by email) ----------
export const roleList = (x: unknown): string[] => (typeof x === "string" ? [x] : Array.isArray(x) ? x.filter((r): r is string => typeof r === "string") : []);
export function rolesOf(ui: any): string[] { return roleList(ui?.roles); }
// Commands only certain roles may use: a form or action with "role". Several places: any role named there.
export function roleCmdsOf(ui: any): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (cmd: unknown, r: unknown) => { const rs = roleList(r); if (typeof cmd !== "string" || !rs.length) return; const set = out.get(cmd) ?? new Set<string>(); rs.forEach((x) => set.add(x)); out.set(cmd, set); };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) {
    if (sec?.type === "form") add(sec.command, sec.role);
    for (const a of sec?.actions ?? []) add(a?.command, a?.role ?? (sec?.type === "list" ? sec.role : undefined));
  }
  return out;
}
// Fields the server fills with the person's role ("myRole": true), so nobody can claim a role they lack.
export function myRoleFieldsOf(ui: any): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (cmd: unknown, fields: any) => { if (typeof cmd !== "string" || !fields) return; for (const [f, o] of Object.entries<any>(fields)) if (o?.myRole === true) out.set(cmd, (out.get(cmd) ?? new Set<string>()).add(f)); };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) { if (sec?.type === "form") add(sec.command, sec.fields); for (const a of sec?.actions ?? []) add(a?.command, a?.fields); }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}
// May this person run this command? Fills "myRole" fields. Returns the fields to merge, or a refusal.
export function roleGate(cmd: string, body: any, roleCmds: Map<string, Set<string>>, myRole: Map<string, string[]>, held: string[], owner: boolean, all: string[]): { ok: true; fill: Record<string, string> } | { ok: false; error: string } {
  const allowed = roleCmds.get(cmd), mine = owner ? all : held;
  const usable = allowed ? mine.filter((r) => allowed.has(r)) : mine;
  if (allowed && !owner && usable.length === 0) return { ok: false, error: "role_only" };
  const fill: Record<string, string> = {};
  for (const f of myRole.get(cmd) ?? []) {
    const asked = typeof body?.[f] === "string" ? body[f] : "";
    if (usable.includes(asked)) fill[f] = asked;
    else if (usable.length === 1) fill[f] = usable[0]!;
    else return { ok: false, error: usable.length ? "pick_role" : "role_only" };
  }
  return { ok: true, fill };
}
export type ViewAccess = { who: "public" | "signedIn" | "owner" | "role"; mine: Record<string, string[]> | null; roles: string[]; hide?: Record<string, string[]> };
export function viewAccessOf(ui: any): Map<string, ViewAccess> {
  const uses = new Map<string, any[]>();
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) if ((sec?.type === "list" || sec?.type === "stat") && typeof sec.view === "string") uses.set(sec.view, [...(uses.get(sec.view) ?? []), sec]);
  const out = new Map<string, ViewAccess>();
  for (const [view, secs] of uses) {
    // Owner and role sections are read in full by the people they name; everyone else gets what the
    // remaining sections allow. "mine" with "private" on every remaining list means each person's own rows.
    // Owner-only sections do not lift the filter (wallet v2 leaked that way); several "mine" columns on one
    // list mean a row is yours if any names you (escrow buyer/seller).
    const roles = [...new Set(secs.flatMap((s) => (s.owner === true ? [] : roleList(s.role))))];
    const people = secs.filter((s) => s.owner !== true && roleList(s.role).length === 0);
    if (!people.length) { out.set(view, { who: roles.length ? "role" : "owner", mine: null, roles }); continue; }
    const signed = people.every((s) => s.private === true);
    // A private stat next to "mine" lists counts the person's own rows: it must not lift the filter (approvals v4
    // leaked every request through a private "My requests" count).
    const lists = people.filter((s) => s.type === "list");
    const mineAll = signed && lists.length > 0 && lists.every((s) => typeof s.mine === "string");
    const mine: Record<string, string[]> = {};
    if (mineAll) for (const s of lists) { const l = typeof s.list === "string" ? s.list : "items"; mine[l] = [...new Set([...(mine[l] ?? []), s.mine])]; }
    // A public list next to a "mine" list: the rows are everyone's to see, but the column naming the
    // person a row belongs to is blanked on other people's rows (the page only shows it to that person;
    // hosted Elm Street Tool Co-op returned who had every tool to anyone with curl).
    const hide: Record<string, string[]> = {};
    if (!mineAll) for (const s of lists) if (typeof s.mine === "string") { const l = typeof s.list === "string" ? s.list : "items"; hide[l] = [...new Set([...(hide[l] ?? []), s.mine])]; }
    out.set(view, { who: signed ? "signedIn" : "public", mine: mineAll ? mine : null, roles, hide });
  }
  return out;
}
// Applies a view's access to what it returns: a status other than 200 means refuse.
export function viewFor(access: ViewAccess | undefined, state: any, person: { handle: string } | null, owner: boolean, held: string[] = []): { status: number; state?: any } {
  const a = access ?? { who: "public", mine: null, roles: [] };
  if (owner || (person && held.some((r) => a.roles.includes(r)))) return { status: 200, state };
  if (a.who === "owner" || a.who === "role") return { status: person ? 403 : 401 };
  if (a.who === "signedIn" && !person) return { status: 401 };
  const yours = (r: any, cols: string[]) => !!person && cols.some((c) => String(r?.[c]) === String(person.handle));
  if (!a.mine) {
    if (!a.hide || !Object.keys(a.hide).length) return { status: 200, state };
    const shown: any = { ...(state ?? {}) };
    for (const [list, cols] of Object.entries(a.hide)) if (Array.isArray(state?.[list]))
      shown[list] = state[list].map((r: any) => (r && typeof r === "object" && !yours(r, cols) ? { ...r, ...Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, ""])) } : r));
    return { status: 200, state: shown };
  }
  const out: any = {};
  for (const [list, cols] of Object.entries(a.mine)) out[list] = (state?.[list] ?? []).filter((r: any) => cols.some((c) => String(r?.[c]) === String(person!.handle)));
  return { status: 200, state: out };
}
