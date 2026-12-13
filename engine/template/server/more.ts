// Fixed by Choony: what an app can do beyond one request at a time. Read from ui/app.json, used by
// server/Worker.ts (and the local preview), and kept free of Effect so each part can be tested alone.
//
//  - The clock: a field marked "now": true is filled by the server with the time in milliseconds, so
//    the model can hold rules about time ("bookings close two hours before") and the prover checks
//    them for every time.
//  - Scheduled actions ("schedule"): the server runs a command by itself every quarter hour, hour or
//    day, once, or once for each row of a list that has come due.
//  - Reminders ("remind" on an action): after the action, the person who took it gets an email a set
//    time before the moment its row names.
//  - Cancelling ("cancels" on an action): undoes an earlier action of the same person; with
//    "refund": true the payment for it comes back.
//  - Follow-ups ("then" on an action): the server runs another command for the first row of a list
//    that matches, such as offering a freed seat to the first person waiting.
//  - Repeating ("repeat" on an owner's form): one form fills a weekly or daily series.
//  - Memberships ("every" on a price): a monthly or yearly payment; "ends" runs when it stops.
//  - Discount codes, invite-only sign-in and two-step sign-in, which need nothing in the model.

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
const isCmd = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(x);
const isName = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(x);
const strMap = (x: unknown): Record<string, string> | null => {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) { if (!isName(k) || !isName(v)) return null; out[k] = v; }
  return Object.keys(out).length ? out : null;
};
const ms = (x: unknown, max = 366 * 86400000): number | null => { const n = Number(x); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : null; };

// Every form and action in the screens, with the section it sits in.
export function actionsOf(ui: any): { spec: any; sec: any }[] {
  const out: { spec: any; sec: any }[] = [];
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) {
    if (sec?.type === "form" && isCmd(sec.command)) out.push({ spec: sec, sec });
    for (const a of sec?.actions ?? []) if (isCmd(a?.command)) out.push({ spec: a, sec });
  }
  return out;
}

// ---------- The clock ----------
export function nowFieldsOf(ui: any): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  for (const { spec } of actionsOf(ui)) for (const [f, o] of Object.entries<any>(spec.fields ?? {})) if (o?.now === true) out.set(spec.command, (out.get(spec.command) ?? new Set()).add(f));
  // A scheduled command and a follow-up have no form: they name their clock fields themselves.
  for (const s of schedulesOf(ui)) for (const f of s.now) out.set(s.command, (out.get(s.command) ?? new Set()).add(f));
  for (const t of thensOf(ui).values()) for (const f of t.now) out.set(t.command, (out.get(t.command) ?? new Set()).add(f));
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}
export const nowFill = (fields: string[] | undefined, at = Date.now()) => Object.fromEntries((fields ?? []).map((f) => [f, at]));

// ---------- Scheduled actions ----------
export type Schedule = { command: string; every: number; now: string[]; rows: null | { view: string; list: string; fill: Record<string, string>; due: null | { column: string; before: number } } };
const EVERY: Record<string, number> = { "15min": 900000, hour: 3600000, day: 86400000 };
export function schedulesOf(ui: any): Schedule[] {
  const out: Schedule[] = [];
  for (const s of Array.isArray(ui?.schedule) ? ui.schedule.slice(0, 10) : []) {
    if (!isCmd(s?.command) || !EVERY[s?.every ?? "hour"]) continue;
    const now = Array.isArray(s.now) ? s.now.filter(isName) : typeof s.now === "string" && isName(s.now) ? [s.now] : [];
    let rows: Schedule["rows"] = null;
    if (s.rows) {
      const fill = strMap(s.rows.fill);
      if (!isName(s.rows.view) || !isName(s.rows.list) || !fill) continue;
      const due = s.rows.due && isName(s.rows.due.column) ? { column: s.rows.due.column, before: ms(s.rows.due.before ?? 0) ?? 0 } : null;
      rows = { view: s.rows.view, list: s.rows.list, fill, due };
    }
    out.push({ command: s.command, every: EVERY[s.every ?? "hour"]!, now, rows });
  }
  return out;
}
// Is a scheduled action due on this tick? Each one runs at most once per period of its own.
export const periodOf = (s: Schedule, at: number) => Math.floor(at / s.every);

// ---------- Reminders ----------
export type Remind = { view: string; list: string; match: Record<string, string>; at: string; before: number; line: string };
export function remindsOf(ui: any): Map<string, Remind> {
  const out = new Map<string, Remind>();
  for (const { spec } of actionsOf(ui)) {
    const r = spec.remind, match = strMap(r?.match);
    if (!r || !isName(r.view) || !isName(r.list) || !match || !isName(r.at)) continue;
    out.set(spec.command, { view: r.view, list: r.list, match, at: r.at, before: ms(r.before ?? 86400000) ?? 86400000, line: String(r.line ?? "A reminder").slice(0, 160) });
  }
  return out;
}
// The row a reminder is about: the first row whose columns equal the action's matched fields.
export const rowFor = (rows: any[], match: Record<string, string>, input: Record<string, unknown>) =>
  (Array.isArray(rows) ? rows : []).find((r) => Object.entries(match).every(([field, col]) => String(r?.[col]) === String(input?.[field])));
// When a reminder is sent: "before" ahead of the row's time. Too late (the moment has passed) is never.
export function reminderDue(row: any, r: Remind, now: number): "wait" | "send" | "drop" {
  const at = Number(row?.[r.at]);
  if (!row || !Number.isFinite(at)) return "drop";
  if (now >= at) return "drop";
  return now >= at - r.before ? "send" : "wait";
}

// ---------- Cancelling, with or without the money back ----------
// refund: true gives all the money back; {"keep": cents} or {"keepPercent": n} keeps a late-cancel fee.
export type Cancel = { of: string; refund: boolean; keep: number; keepPercent: number };
export function cancelsOf(ui: any): Map<string, Cancel> {
  const out = new Map<string, Cancel>();
  for (const { spec } of actionsOf(ui)) if (isCmd(spec.cancels) && spec.cancels !== spec.command) {
    const r = spec.refund, part = r && typeof r === "object";
    out.set(spec.command, { of: spec.cancels, refund: r === true || !!part, keep: part ? Math.max(0, Math.round(Number(r.keep) || 0)) : 0, keepPercent: part ? Math.min(100, Math.max(0, Math.round(Number(r.keepPercent) || 0))) : 0 });
  }
  return out;
}
// What comes back of a payment when a cancel keeps a fee.
export const refundBack = (paid: number, c: Cancel) => Math.max(0, Math.round(paid - c.keep - (paid * c.keepPercent) / 100));
// The fields an action and the one it cancels have in common (a class and a person): what ties a
// cancel to its booking. Read from each command's JSON schema (the manifest's "schema").
export function fieldNamesOf(doc: any): string[] {
  const seen = new Set<any>();
  const walk = (x: any): string[] | null => {
    if (!x || typeof x !== "object" || seen.has(x)) return null; seen.add(x);
    if (x.properties && typeof x.properties === "object" && !Array.isArray(x.properties)) return Object.keys(x.properties).filter((k) => k !== "_tag");
    for (const k of ["schema", "anyOf", "allOf", "oneOf"]) { const v = x[k]; for (const y of Array.isArray(v) ? v : [v]) { const r = walk(y); if (r) return r; } }
    for (const v of Object.values(x.$defs ?? x.definitions ?? {})) { const r = walk(v); if (r) return r; }
    return null;
  };
  return walk(doc) ?? [];
}
// The time fields are left out: a booking and its cancel are made at different times.
export function sharedFields(a: string[], b: string[], skip: string[] = []): string[] { const fb = new Set(b); return a.filter((f) => fb.has(f) && !skip.includes(f)).sort(); }
export async function matchKey(cmd: string, fields: string[], input: Record<string, unknown>) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode(JSON.stringify([cmd, ...fields.map((f) => String(input?.[f] ?? ""))])));
  return hex(h).slice(0, 40);
}

// ---------- Follow-ups ----------
export type Then = { command: string; view: string; list: string; match: Record<string, string>; fill: Record<string, string>; now: string[]; tell: string | null; line: string };
export function thensOf(ui: any): Map<string, Then> {
  const out = new Map<string, Then>();
  for (const { spec } of actionsOf(ui)) {
    const t = spec.then, match = strMap(t?.match), fill = strMap(t?.fill);
    if (!t || !isCmd(t.command) || !isName(t.view) || !isName(t.list) || !match || !fill) continue;
    const now = Array.isArray(t.now) ? t.now.filter(isName) : typeof t.now === "string" && isName(t.now) ? [t.now] : [];
    out.set(spec.command, { command: t.command, view: t.view, list: t.list, match, fill, now, tell: isName(t.tell) ? t.tell : null, line: String(t.line ?? "").slice(0, 160) });
  }
  return out;
}
// The first row of the list whose "match" columns equal the action's fields ({column: field}).
export const firstMatch = (rows: any[], match: Record<string, string>, input: Record<string, unknown>) =>
  (Array.isArray(rows) ? rows : []).find((r) => Object.entries(match).every(([col, field]) => String(r?.[col]) === String(input?.[field])));
export const fillFrom = (row: any, fill: Record<string, string>) => Object.fromEntries(Object.entries(fill).map(([field, col]) => [field, row?.[col]]));

// Commands the server runs by itself (scheduled, follow-ups, a membership's end and renewal). From
// outside only the owner may send them, so nobody can run "end this membership" on someone else.
export function systemCmdsOf(ui: any): Set<string> {
  const out = new Set<string>();
  for (const s of schedulesOf(ui)) out.add(s.command);
  for (const t of thensOf(ui).values()) out.add(t.command);
  for (const { spec } of actionsOf(ui)) { const p = spec.price; if (p && isCmd(p.ends)) out.add(p.ends); if (p && isCmd(p.renews)) out.add(p.renews); }
  return out;
}

// ---------- Repeating ----------
export type Repeat = { date: string; id: string; every: number; max: number };
export function repeatsOf(ui: any): Map<string, Repeat> {
  const out = new Map<string, Repeat>();
  for (const { spec } of actionsOf(ui)) {
    const r = spec.repeat;
    if (!r || !isName(r.date) || !isName(r.id) || !["day", "week"].includes(r.every ?? "week")) continue;
    out.set(spec.command, { date: r.date, id: r.id, every: (r.every ?? "week") === "day" ? 86400000 : 7 * 86400000, max: Math.min(52, Math.max(2, Math.round(Number(r.max ?? 12)) || 12)) });
  }
  return out;
}
// The commands one form makes: the first as filled in, then each one a period later, with its own id.
export function expandRepeat(r: Repeat, input: Record<string, unknown>, times: unknown): Record<string, unknown>[] | null {
  const n = Math.round(Number(times ?? 1));
  if (!Number.isInteger(n) || n < 1 || n > r.max) return null;
  const start = Number(input[r.date]);
  if (n > 1 && !Number.isFinite(start)) return null;
  return Array.from({ length: n }, (_, k) => (k === 0 ? { ...input } : { ...input, [r.date]: start + k * r.every, [r.id]: `${String(input[r.id])}-${k + 1}` }));
}

// ---------- Memberships ----------
export type Every = "month" | "year";
export const everyOf = (price: any): Every | null => (price?.every === "month" || price?.every === "year" ? price.every : null);

// ---------- Discount codes ----------
// A gift card is a code with a balance: each use takes what it pays for, until nothing is left.
export type Code = { code: string; percent?: number; cents?: number; max?: number; used: number; until?: number; off?: boolean; balance?: number; gift?: boolean };
export const cleanCode = (x: unknown) => String(x ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24);
export function newCode(b: any): Code | string {
  const code = cleanCode(b?.code);
  if (code.length < 3) return "bad_code";
  const percent = b?.percent != null && b.percent !== "" ? Math.round(Number(b.percent)) : undefined;
  const cents = b?.cents != null && b.cents !== "" ? Math.round(Number(b.cents)) : undefined;
  if ((percent == null) === (cents == null)) return "percent_or_amount";
  if (percent != null && !(percent >= 1 && percent <= 100)) return "bad_percent";
  if (cents != null && !(cents >= 100 && cents <= 1_000_000)) return "bad_amount";
  const max = b?.max != null && b.max !== "" ? Math.round(Number(b.max)) : undefined;
  if (max != null && !(max >= 1 && max <= 100000)) return "bad_max";
  const until = b?.until != null && b.until !== "" ? Number(b.until) : undefined;
  if (until != null && !Number.isFinite(until)) return "bad_date";
  return { code, ...(percent != null ? { percent } : {}), ...(cents != null ? { cents } : {}), ...(max != null ? { max } : {}), ...(until != null ? { until } : {}), used: 0 };
}
// How much a code takes off a total (never more than the total), or why it does not apply.
export function discount(codes: Code[], asked: unknown, total: number, now = Date.now()): { ok: true; code: string; off: number } | { ok: false; error: string } | null {
  const want = cleanCode(asked);
  if (!want) return null;
  const c = codes.find((x) => x.code === want);
  if (!c || c.off) return { ok: false, error: "code_unknown" };
  if (c.until != null && now > c.until) return { ok: false, error: "code_expired" };
  if (c.max != null && c.used >= c.max) return { ok: false, error: "code_used_up" };
  if (c.balance != null) return c.balance > 0 ? { ok: true, code: c.code, off: Math.min(total, c.balance) } : { ok: false, error: "code_used_up" };
  const off = c.percent != null ? Math.round((total * c.percent) / 100) : Math.min(total, c.cents ?? 0);
  return { ok: true, code: c.code, off: Math.min(total, Math.max(0, off)) };
}
// Spread a discount over a basket's lines in proportion, so each line's refund stays fair.
export function spread(amounts: number[], off: number): number[] {
  const total = amounts.reduce((n, x) => n + x, 0);
  if (!total || off <= 0) return amounts.slice();
  let left = off;
  const cut = amounts.map((a, i) => { const c = i === amounts.length - 1 ? left : Math.min(left, Math.round((a * off) / total)); left -= c; return a - c; });
  return cut;
}

// ---------- Invite-only ----------
export const inviteOnly = (ui: any) => ui?.signIn === true && ui?.invite === true;

// ---------- Two-step sign-in (an authenticator app's six-digit code, RFC 6238) ----------
// The secret is never stored: it is an HMAC of the person and a random value kept with their
// settings, under the app's own secret. Reading the store alone does not give anyone the codes.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(b: Uint8Array) {
  let bits = 0, v = 0, out = "";
  for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(v << (5 - bits)) & 31];
  return out;
}
export async function totpSecret(appSecret: string, email: string, nonce: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`2fa|${email.toLowerCase()}|${nonce}`))).slice(0, 20);
}
export async function totpAt(secret: Uint8Array, step: number) {
  const key = await crypto.subtle.importKey("raw", secret.slice() as Uint8Array<ArrayBuffer>, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8); let s = step;
  for (let i = 7; i >= 0; i--) { msg[i] = s & 0xff; s = Math.floor(s / 256); }
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg)), o = h[19]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}
// The step a code matches (this 30 seconds, or the one before or after for a slow typist), or null.
export async function totpCheck(secret: Uint8Array, code: unknown, now = Date.now()): Promise<number | null> {
  const c = String(code ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const step = Math.floor(now / 30000);
  for (const s of [step, step - 1, step + 1]) if ((await totpAt(secret, s)) === c) return s;
  return null;
}
export const otpauth = (issuer: string, email: string, secret: Uint8Array) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${base32(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

// ---------- Sign in with Apple in the phone app ----------
// The app's server checks Apple's identity token itself: signed by one of Apple's published keys
// (https://appleid.apple.com/auth/keys), issued by Apple, for this app's bundle id, not expired, and
// carrying the one-time value this server handed out.
type Jwk = { kid: string; kty: string; n: string; e: string; alg?: string };
let appleKeys: { at: number; keys: Jwk[] } | null = null;
const b64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export async function verifyIdToken(token: string, o: { issuer: string; audiences: string[]; keys: () => Promise<Jwk[]>; nonce?: (n: string) => Promise<boolean>; now?: number }): Promise<{ email: string; verified: boolean; sub: string } | null> {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  let head: any, body: any;
  try { head = JSON.parse(new TextDecoder().decode(b64u(parts[0]!))); body = JSON.parse(new TextDecoder().decode(b64u(parts[1]!))); } catch { return null; }
  if (head?.alg !== "RS256") return null;
  const jwk = (await o.keys()).find((k) => k.kid === head.kid && k.kty === "RSA");
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(parts[2]!) as Uint8Array<ArrayBuffer>, enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const now = (o.now ?? Date.now()) / 1000;
  const aud = Array.isArray(body.aud) ? body.aud : [body.aud];
  if (body.iss !== o.issuer || !aud.some((a: unknown) => o.audiences.includes(String(a))) || !(Number(body.exp) > now) || !(Number(body.iat ?? 0) <= now + 300)) return null;
  if (o.nonce && !(await o.nonce(String(body.nonce ?? "")))) return null;
  const email = String(body.email ?? "").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return { email, verified: body.email_verified === true || body.email_verified === "true", sub: String(body.sub ?? "") };
}
export async function appleKeysNow(): Promise<Jwk[]> {
  if (appleKeys && Date.now() - appleKeys.at < 6 * 3600000) return appleKeys.keys;
  const r = await fetch("https://appleid.apple.com/auth/keys").then((x) => (x.ok ? x.json() : null), () => null) as any;
  if (Array.isArray(r?.keys)) appleKeys = { at: Date.now(), keys: r.keys };
  return appleKeys?.keys ?? [];
}
// One-time values for a sign-in: "<expiry>.<random>.<mac>", good for ten minutes. The caller keeps the
// used ones until they expire so each is taken once.
export async function makeNonce(mac: (s: string) => Promise<string>, now = Date.now()) {
  const x = Math.floor(now / 1000) + 600, r = hex(crypto.getRandomValues(new Uint8Array(12)));
  return `${x}.${r}.${(await mac(`n|${x}|${r}`)).slice(0, 32)}`;
}
export async function nonceOk(mac: (s: string) => Promise<string>, n: string, now = Date.now()) {
  const [x, r, m] = String(n ?? "").split(".");
  if (!x || !r || !m || !(Number(x) > now / 1000)) return false;
  const want = (await mac(`n|${x}|${r}`)).slice(0, 32);
  return want.length === m.length && want === m;
}
export async function sha256hex(s: string) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }

// ---------- Tickets, check-in and calendars ----------
// "tickets": { "view", "list", "who": "<column naming the person>", "key": ["<columns that make a booking unique>"],
//   "count"?: "<column with how many places>", "event": { "view", "list", "match": { "<booking column>": "<event column>" },
//   "title": "<event column>", "at": "<time column>", "minutes"?: 60 }, "checkin"?: ["<role>", ...] }
// A ticket is a booking row: its code is an HMAC of the row's key values, so it needs no storage, and a
// cancelled booking (the row gone) is no longer a valid ticket. Admissions are kept by code.
export type Tickets = { view: string; list: string; who: string; key: string[]; count: string | null; checkin: string[];
  event: null | { view: string; list: string; match: Record<string, string>; title: string; at: string | null; minutes: number } };
export function ticketsOf(ui: any): Tickets | null {
  const t = ui?.tickets;
  if (!t || !isName(t.view) || !isName(t.list) || !isName(t.who) || !Array.isArray(t.key) || !t.key.length || !t.key.every(isName)) return null;
  const e = t.event, match = strMap(e?.match);
  const event = e && isName(e.view) && isName(e.list) && match && isName(e.title)
    ? { view: e.view, list: e.list, match, title: e.title, at: isName(e.at) ? e.at : null, minutes: Math.min(24 * 60, Math.max(5, Math.round(Number(e.minutes ?? 60)) || 60)) } : null;
  return { view: t.view, list: t.list, who: t.who, key: t.key, count: isName(t.count) ? t.count : null, checkin: Array.isArray(t.checkin) ? t.checkin.filter((r: unknown) => typeof r === "string") : [], event };
}
const B32C = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no I, L, O, U, 0, 1: easy to read out and type
export async function ticketCode(mac: (s: string) => Promise<string>, t: Tickets, row: any) {
  const h = await mac(`tk|${JSON.stringify(t.key.map((k) => String(row?.[k] ?? "")))}`);
  let out = ""; for (let i = 0; i < 10; i++) out += B32C[parseInt(h.slice(i * 2, i * 2 + 2), 16) % 30];
  return out;
}
export const cleanTicket = (x: unknown) => String(x ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
// A ticket as people see it: what, when, for whom, how many places.
export function ticketView(t: Tickets, row: any, events: any[]) {
  const ev = t.event ? (events ?? []).find((r) => Object.entries(t.event!.match).every(([bc, ec]) => String(r?.[ec]) === String(row?.[bc]))) : null;
  const at = ev && t.event!.at != null && Number.isFinite(Number(ev[t.event!.at])) ? Number(ev[t.event!.at]) : null;
  return { title: ev ? String(ev[t.event!.title] ?? "") : t.key.map((k) => String(row?.[k] ?? "")).filter((v) => v !== String(row?.[t.who])).join(" · "),
    at, end: at != null ? at + t.event!.minutes * 60000 : null, who: String(row?.[t.who] ?? ""), count: t.count ? Math.max(1, Number(row?.[t.count]) || 1) : 1,
    // What else tells this booking apart (a seat, a table): the key columns that are neither the person nor the event.
    detail: t.event ? t.key.filter((k) => k !== t.who && !(k in t.event!.match)).map((k) => String(row?.[k] ?? "")).filter(Boolean).join(" · ") : "" };
}
// iCalendar (RFC 5545): one event per ticket, for "Add to calendar" and a feed that stays up to date.
const icsText = (s: string) => String(s).replace(/\\/g, "\\\\").replace(/[;,]/g, (c) => "\\" + c).replace(/\r?\n/g, "\\n");
const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
export function ics(calName: string, items: { uid: string; title: string; at: number; end: number; url?: string; note?: string }[]) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Choony//Tickets//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(calName)}`];
  const stamp = icsTime(Date.now());
  for (const x of items) lines.push("BEGIN:VEVENT", `UID:${x.uid}@choony.app`, `DTSTAMP:${stamp}`, `DTSTART:${icsTime(x.at)}`, `DTEND:${icsTime(x.end)}`, `SUMMARY:${icsText(x.title)}`,
    ...(x.note ? [`DESCRIPTION:${icsText(x.note)}`] : []), ...(x.url ? [`URL:${x.url}`] : []), "END:VEVENT");
  lines.push("END:VCALENDAR");
  // Lines over 75 octets are folded (RFC 5545 3.1).
  return lines.map((l) => { const b = new TextEncoder().encode(l); if (b.length <= 75) return l; let out = "", cur = ""; for (const ch of l) { if (new TextEncoder().encode(cur + ch).length > (out ? 74 : 75)) { out += (out ? "\r\n " : "") + cur; cur = ""; } cur += ch; } return out + "\r\n " + cur; }).join("\r\n") + "\r\n";
}

// ---------- Gift cards ----------
// The owner turns them on with the amounts on offer (settings.gift); a bought card becomes a code with a balance.
export function giftCode() {
  const r = crypto.getRandomValues(new Uint8Array(8)); let out = "";
  for (const b of r) out += B32C[b % 30];
  return `GIFT-${out.slice(0, 4)}-${out.slice(4)}`;
}
export function giftAmounts(x: unknown): number[] {
  return (Array.isArray(x) ? x : []).map((n) => Math.round(Number(n))).filter((n) => n >= 500 && n <= 100000).slice(0, 6);
}

// ---------- Notifications on phones ----------
// Web Push (RFC 8030) with VAPID (RFC 8292): the app's own key pair, made once and kept in its store. A
// push carries no data; the phone's service worker then fetches what to show from the app (its inbox),
// so nothing needs encrypting. Native apps register an Expo push token instead (exp.host).
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export async function newVapid(): Promise<JsonWebKey> {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return crypto.subtle.exportKey("jwk", (k as CryptoKeyPair).privateKey);
}
export const vapidPublic = (jwk: JsonWebKey) => b64url(new Uint8Array([4, ...unb64url(jwk.x!), ...unb64url(jwk.y!)]));
export async function vapidHeader(jwk: JsonWebKey, endpoint: string, contact = "https://choony.app") {
  const aud = new URL(endpoint).origin, now = Math.floor(Date.now() / 1000);
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const data = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud, exp: now + 12 * 3600, sub: contact })}`;
  const key = await crypto.subtle.importKey("jwk", { ...jwk, key_ops: ["sign"] }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(data)));
  return `vapid t=${data}.${b64url(sig)}, k=${vapidPublic(jwk)}`;
}
// A subscription the browser gave the page: only the push services of the big browsers are accepted.
export function cleanSubscription(x: any): { endpoint: string } | null {
  const e = String(x?.endpoint ?? "");
  try { const u = new URL(e); if (u.protocol !== "https:" || !/(^|\.)(googleapis\.com|push\.apple\.com|mozilla\.com|mozaws\.net|windows\.com|notify\.windows\.com)$/.test(u.hostname)) return null; } catch { return null; }
  return { endpoint: e };
}
// An iPhone or Mac app's device token for Apple's push service, with the app it belongs to.
export function cleanApns(x: any, bundles: string[]): { t: string; b: string; e: "production" | "development" } | null {
  const t = String(x?.token ?? "").toLowerCase(), b = String(x?.bundle ?? "");
  if (!/^[0-9a-f]{64,200}$/.test(t) || !bundles.includes(b)) return null;
  return { t, b, e: x?.env === "development" ? "development" : "production" };
}
// A phone number for texts: North American 10 digits (1 added), or 11 to 15 digits with the country code.
export function cleanPhone(x: unknown): string | null {
  const t = String(x ?? "").trim();
  if (!/^\+?[\d\s().-]{7,22}$/.test(t)) return null;
  let d = t.replace(/\D/g, "");
  if (d.length === 10) d = "1" + d;
  if (d.length < 11 || d.length > 15 || (d.length === 11 && /^1[01]/.test(d))) return null;
  return d;
}
// An Android app's Firebase registration token, with the app it belongs to.
export function cleanFcm(x: any, apps: string[]): { t: string; b: string } | null {
  const t = String(x?.token ?? ""), b = String(x?.app ?? "");
  if (!/^[\w:-]{100,400}$/.test(t) || !apps.includes(b)) return null;
  return { t, b };
}
export const isExpoToken = (x: unknown) => typeof x === "string" && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/.test(x);

// ---------- The app's language ----------
// The language the app's own words are written in (screens, buttons, titles): ui.lang when set, else read
// from those words. The page's fixed words follow it, so no screen mixes two languages. ui.langs lists
// more languages the app's words come in; the visitor's choice then wins among them.
const LANG_WORDS: Record<"en" | "fr" | "es", string[]> = {
  en: ["the", "and", "of", "to", "your", "my", "for", "with", "book", "an", "is", "in", "on", "this", "you", "our", "add", "new", "join", "month", "class", "classes"],
  fr: ["le", "les", "des", "du", "et", "votre", "vos", "mon", "mes", "pour", "avec", "une", "au", "aux", "nous", "réserver", "ajouter", "cours", "mois", "être", "à", "été", "rejoindre"],
  es: ["el", "los", "las", "del", "y", "tu", "tus", "mis", "para", "con", "una", "al", "nuestro", "reservar", "añadir", "clases", "mes", "está", "unirse", "tienda"],
};
export function appLangs(ui: any): string[] {
  const ok = (x: unknown) => { const l = String(x ?? "").slice(0, 2).toLowerCase(); return l === "en" || l === "fr" || l === "es" ? l : ""; };
  let main = ok(ui?.lang);
  if (!main) {
    const text: string[] = [];
    const walk = (x: any, k = "") => { if (typeof x === "string") { if (/^(title|label|text|line|tagline|submit|done|empty|hint|name)$/.test(k)) text.push(x); } else if (Array.isArray(x)) x.forEach((y) => walk(y, k)); else if (x && typeof x === "object") for (const [kk, v] of Object.entries(x)) walk(v, kk); };
    walk(ui);
    const words = text.join(" ").toLowerCase().match(/[a-zà-ÿñ]+/g) ?? [];
    const score = (l: "en" | "fr" | "es") => words.filter((w) => LANG_WORDS[l].includes(w)).length;
    const s = { en: score("en"), fr: score("fr"), es: score("es") };
    main = s.fr > s.en && s.fr >= s.es && s.fr >= 2 ? "fr" : s.es > s.en && s.es > s.fr && s.es >= 2 ? "es" : "en";
  }
  return [main, ...(Array.isArray(ui?.langs) ? ui.langs.map(ok).filter((l: string) => l && l !== main) : [])].filter((l, i, a) => a.indexOf(l) === i);
}

// ---------- Passkeys (WebAuthn Level 2) ----------
// Registration takes "none" attestation (the key is trusted for what it signs, not for who made it), so
// only the authenticator data is read. ES256 and RS256 keys. The challenge is a signed one-time value.
type Cbor = any;
export function cbor(b: Uint8Array): Cbor {
  let i = 0;
  const len = (ai: number) => { if (ai < 24) return ai; let n = 0, k = ai === 24 ? 1 : ai === 25 ? 2 : ai === 26 ? 4 : ai === 27 ? 8 : -1; if (k < 0) throw new Error("cbor: length"); while (k--) n = n * 256 + b[i++]!; return n; };
  const item = (): Cbor => {
    if (i >= b.length) throw new Error("cbor: end");
    const ib = b[i++]!, mt = ib >> 5, ai = ib & 31;
    if (mt === 7) { if (ai === 20) return false; if (ai === 21) return true; if (ai === 22 || ai === 23) return null; throw new Error("cbor: simple"); }
    const n = len(ai);
    if (mt === 0) return n;
    if (mt === 1) return -1 - n;
    if (mt === 2) { const v = b.slice(i, i + n); i += n; return v; }
    if (mt === 3) { const v = new TextDecoder().decode(b.slice(i, i + n)); i += n; return v; }
    if (mt === 4) { const a = []; for (let k = 0; k < n; k++) a.push(item()); return a; }
    if (mt === 5) { const m = new Map(); for (let k = 0; k < n; k++) { const key = item(); m.set(key, item()); } return m; }
    if (mt === 6) return item();
    throw new Error("cbor: type");
  };
  const v = item();
  return Object.assign(v instanceof Map || typeof v === "object" ? v : { v }, { [Symbol.for("cbor.end")]: i });
}
// How many bytes one CBOR item takes (the credential key sits inside the authenticator data, extensions may follow).
function cborLength(b: Uint8Array) { return (cbor(b) as any)[Symbol.for("cbor.end")] as number; }
export function authData(b: Uint8Array) {
  if (b.length < 37) return null;
  const flags = b[32]!, counter = ((b[33]! << 24) | (b[34]! << 16) | (b[35]! << 8) | b[36]!) >>> 0;
  const out: { rpIdHash: Uint8Array; up: boolean; uv: boolean; counter: number; credId?: Uint8Array; cose?: Map<number, any> } = { rpIdHash: b.slice(0, 32), up: !!(flags & 1), uv: !!(flags & 4), counter };
  if (flags & 0x40) {
    if (b.length < 55) return null;
    const n = (b[53]! << 8) | b[54]!; out.credId = b.slice(55, 55 + n);
    const rest = b.slice(55 + n); out.cose = cbor(rest.slice(0, cborLength(rest)));
  }
  return out;
}
const b64uBytes = (s: string) => unb64url(String(s ?? ""));
export function coseJwk(cose: Map<number, any> | undefined): { jwk: JsonWebKey; alg: -7 | -257 } | null {
  if (!(cose instanceof Map)) return null;
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1 && cose.get(-2) instanceof Uint8Array && cose.get(-3) instanceof Uint8Array) return { jwk: { kty: "EC", crv: "P-256", x: b64url(cose.get(-2)), y: b64url(cose.get(-3)), ext: true }, alg: -7 };
  if (kty === 3 && alg === -257 && cose.get(-1) instanceof Uint8Array && cose.get(-2) instanceof Uint8Array) return { jwk: { kty: "RSA", n: b64url(cose.get(-1)), e: b64url(cose.get(-2)), alg: "RS256", ext: true }, alg: -257 };
  return null;
}
// An ES256 signature arrives DER-encoded; WebCrypto wants the two 32-byte halves.
export function derToRaw(der: Uint8Array): Uint8Array | null {
  if (der[0] !== 0x30) return null;
  let p = 2; const out = new Uint8Array(64);
  for (let k = 0; k < 2; k++) {
    if (der[p] !== 0x02) return null;
    let n = der[p + 1]!, v = der.slice(p + 2, p + 2 + n); p += 2 + n;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) return null;
    out.set(v, k * 32 + 32 - v.length);
  }
  return out;
}
const sha = async (b: Uint8Array | string) => new Uint8Array(await crypto.subtle.digest("SHA-256", (typeof b === "string" ? new TextEncoder().encode(b) : b) as BufferSource));
const eqBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, k) => x === b[k]);
function clientOk(raw: Uint8Array, want: { type: string; challenge: string; origins: string[] }) {
  try { const c = JSON.parse(new TextDecoder().decode(raw)); return c.type === want.type && c.challenge === want.challenge && want.origins.includes(c.origin) ? c : null; } catch { return null; }
}
export type Passkey = { id: string; jwk: JsonWebKey; alg: -7 | -257; counter: number; email: string; name: string; at: number; label?: string };
export async function passkeyRegister(resp: any, want: { challenge: string; origins: string[]; rpId: string }): Promise<Omit<Passkey, "email" | "name" | "at"> | null> {
  try {
    const cd = b64uBytes(resp?.response?.clientDataJSON); if (!clientOk(cd, { type: "webauthn.create", ...want })) return null;
    const att = cbor(b64uBytes(resp?.response?.attestationObject)) as Map<string, any>, ad = att instanceof Map ? att.get("authData") : null;
    const d = ad instanceof Uint8Array ? authData(ad) : null;
    if (!d || !d.up || !d.credId || !eqBytes(d.rpIdHash, await sha(want.rpId))) return null;
    const k = coseJwk(d.cose); if (!k) return null;
    await crypto.subtle.importKey("jwk", k.jwk, k.alg === -7 ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const id = b64url(d.credId); if (id !== String(resp?.id ?? id)) return null;
    return { id, jwk: k.jwk, alg: k.alg, counter: d.counter };
  } catch { return null; }
}
export async function passkeyAssert(resp: any, key: Pick<Passkey, "jwk" | "alg" | "counter">, want: { challenge: string; origins: string[]; rpId: string }): Promise<{ counter: number } | null> {
  try {
    const cd = b64uBytes(resp?.response?.clientDataJSON); if (!clientOk(cd, { type: "webauthn.get", ...want })) return null;
    const ad = b64uBytes(resp?.response?.authenticatorData), d = authData(ad);
    if (!d || !d.up || !eqBytes(d.rpIdHash, await sha(want.rpId))) return null;
    // A counter that does not move forward (when the key keeps one) is a cloned key.
    if ((d.counter || key.counter) && d.counter <= key.counter) return null;
    const data = new Uint8Array([...ad, ...(await sha(cd))]), sig = b64uBytes(resp?.response?.signature);
    const ck = await crypto.subtle.importKey("jwk", key.jwk, key.alg === -7 ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = key.alg === -7 ? await (async () => { const raw = derToRaw(sig); return !!raw && crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, ck, raw as BufferSource, data as BufferSource); })() : await crypto.subtle.verify("RSASSA-PKCS1-v1_5", ck, sig as BufferSource, data as BufferSource);
    return ok ? { counter: d.counter } : null;
  } catch { return null; }
}
// The user handle given to the authenticator: not the email itself (the browser may show it to other sites' code).
export const b64urlText = (s: string) => b64url(new TextEncoder().encode(s));
export const passkeyUser = async (email: string) => b64url((await sha(`choony-user|${email.toLowerCase()}`)).slice(0, 16));

// ---------- Reserved seats ----------
// A field of an action (or a form) with "seatMap" picks one seat on a drawn map:
//   "seatMap": { "rows": 6 | ["A", "B", ...], "per": 12, "aisles": [4, 8], "missing": ["A1", "A12"],
//                "from": "<View>.<list>.<seat column>", "match": { "<column of that list>": "<field of this request>" } }
// A seat is "<row><number>" (C7). Taken seats are that list's seat values on rows whose match columns equal
// this request's fields (the same show, the same night). The engine refuses a seat that is not on the map
// or is taken, whatever the app's own rules say.
export type SeatMap = { command: string; field: string; rows: string[]; per: number; aisles: number[]; missing: string[]; view: string; list: string; column: string; match: Record<string, string> };
const ROW_NAMES = "ABCDEFGHJKLMNPQRSTUVWXYZ".split(""); // no I or O: they read as 1 and 0
export function seatSpec(x: any): Omit<SeatMap, "command" | "field"> | null {
  if (!x || typeof x !== "object") return null;
  const [view, list, column] = String(x.from ?? "").split(".");
  if (!isName(view) || !isName(list) || !isName(column)) return null;
  const rows = Array.isArray(x.rows) ? x.rows.map((r: unknown) => String(r).trim().slice(0, 3)).filter((r: string) => /^[A-Za-z0-9]{1,3}$/.test(r)).slice(0, 40) : ROW_NAMES.slice(0, Math.max(1, Math.min(24, Math.round(Number(x.rows) || 0))));
  const per = Math.max(1, Math.min(60, Math.round(Number(x.per) || 0)));
  if (!rows.length || !Number(x.per)) return null;
  const aisles = (Array.isArray(x.aisles) ? x.aisles : []).map((n: unknown) => Math.round(Number(n))).filter((n: number) => n >= 1 && n < per);
  const missing = (Array.isArray(x.missing) ? x.missing : []).map((s: unknown) => String(s).toUpperCase());
  return { rows: rows.map((r: string) => r.toUpperCase()), per, aisles, missing, view: view!, list: list!, column: column!, match: strMap(x.match) ?? {} };
}
export function seatMapsOf(ui: any): Map<string, SeatMap[]> {
  const out = new Map<string, SeatMap[]>();
  const add = (command: unknown, fields: any) => { if (typeof command !== "string") return; for (const [field, o] of Object.entries<any>(fields ?? {})) { const s = seatSpec(o?.seatMap); if (s) out.set(command, [...(out.get(command) ?? []).filter((x) => x.field !== field), { command, field, ...s }]); } };
  for (const sc of ui?.screens ?? []) for (const sec of sc?.sections ?? []) { if (sec?.type === "form") add(sec.command, sec.fields); for (const a of sec?.actions ?? []) add(a?.command, a?.fields); }
  return out;
}
export const seatIds = (m: Pick<SeatMap, "rows" | "per" | "missing">) => m.rows.flatMap((r) => Array.from({ length: m.per }, (_, i) => `${r}${i + 1}`)).filter((id) => !m.missing.includes(id));
export const seatValid = (m: Pick<SeatMap, "rows" | "per" | "missing">, v: unknown) => typeof v === "string" && seatIds(m).includes(v.toUpperCase());
export function seatsTaken(m: Pick<SeatMap, "column" | "match">, rows: any[], input: any): string[] {
  return (rows ?? []).filter((r) => Object.entries(m.match).every(([col, field]) => String(r?.[col]) === String(input?.[field]))).map((r) => String(r?.[m.column] ?? "").toUpperCase()).filter(Boolean);
}
