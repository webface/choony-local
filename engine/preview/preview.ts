// Local preview of a built app (laptop R&D, branch local-qwen). Same model, same page, same /api routes
// as server/Worker.ts, but storage is Alchemy's in-memory store and sign-in is simulated (no email).
import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ManagedRuntime from "effect/ManagedRuntime";
import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { App } from "../src/App.model.ts";
import { AppApi } from "./Api.ts";
import { page, rules, fonts } from "./assets.ts";
import { shapeOf } from "./shape.ts";
import { iapOf, normFieldsOf, normalized, meFieldsOf, pricesOf, unitsOf, ownerCmdsOf, viewAccessOf, viewFor, rolesOf, roleCmdsOf, myRoleFieldsOf, roleGate, bundleIdsOf } from "./auth.ts";
import fs from "node:fs";
import * as More from "./more.ts";
import { qrPng, qrSvg } from "./qr.ts";
import { createHmac } from "node:crypto";
const viewAccess = viewAccessOf((rules as any).ui);

const OWNER = (process.env.PREVIEW_OWNER ?? "rui@bikecoop.test").toLowerCase();
const PORT = Number(process.env.PORT ?? 8899);
const rt = ManagedRuntime.make(App.layer(Layer.empty).pipe(Layer.provide(Domain.InMemory)));
const R: any = rules;
const commands: any[] = (App as any).commands ?? [];
const byTag = new Map(commands.map((c: any) => [c.tag ?? c.identifier, c]));
const shape = shapeOf(App);
const viewNames = new Set(shape.views.map((v: any) => v.name));
const meFields = meFieldsOf(R.ui), ownerCmds = ownerCmdsOf(R.ui), normFields = normFieldsOf(R.ui);
// What the app does by itself (server/more.ts), as the cloud server does it. The preview keeps its own
// clock, which the owner may move forward (/api/owner/clock) to try time rules and reminders now.
const seatMaps = More.seatMapsOf(R.ui), nowFields = More.nowFieldsOf(R.ui), schedules = More.schedulesOf(R.ui), reminds = More.remindsOf(R.ui), cancels = More.cancelsOf(R.ui);
const thens = More.thensOf(R.ui), repeats = More.repeatsOf(R.ui), INVITE = More.inviteOnly(R.ui);
for (const c of More.systemCmdsOf(R.ui)) ownerCmds.add(c);
let clockOffset = 0;
const clock = () => Date.now() + clockOffset;
// The store the cloud app keeps in KV: codes, invites, settings, two-step, reminders, payments a cancel refunds.
const STORE_FILE = process.env.PREVIEW_DATA ? process.env.PREVIEW_DATA + "/store.json" : "";
const kv: Record<string, any> = (() => { try { return STORE_FILE ? JSON.parse(fs.readFileSync(STORE_FILE, "utf8")) : {}; } catch { return {}; } })();
const kvSave = () => { if (STORE_FILE) try { fs.writeFileSync(STORE_FILE, JSON.stringify(kv)); } catch {} };
// Emails the cloud app would send: kept here (and in /data/outbox.jsonl) instead.
const outbox: any[] = [];
const OUTBOX = process.env.PREVIEW_DATA ? process.env.PREVIEW_DATA + "/outbox.jsonl" : "";
// Every email to a person also wakes their phones and browsers that turned notifications on (real Web Push, from here).
const pushTo = async (email: string, title: string, body: string) => {
  const subs = kv[`push:${email}`]; if (!subs?.web?.length) return;
  kv[`inbox:${email}`] = [...(kv[`inbox:${email}`] ?? []), { id: randomUUID().slice(0, 8), title, body, at: clock() }].slice(-20); kvSave();
  if (!kv.vapid) { kv.vapid = await More.newVapid(); kvSave(); }
  for (const s of subs.web) { const r = await More.vapidHeader(kv.vapid, s.endpoint).then((auth) => fetch(s.endpoint, { method: "POST", headers: { authorization: auth, ttl: "86400", "content-length": "0" } })).then((x) => x.status, () => 0); console.log("push", email, r); }
};
const mailOut = (m: { to: string; line: string; fields?: any }) => { const x = { ...m, at: new Date(clock()).toISOString() }; outbox.push(x); if (OUTBOX) try { fs.appendFileSync(OUTBOX, JSON.stringify(x) + "\n"); } catch {} console.log("mail", m.to, m.line);
  pushTo(String(m.to).toLowerCase(), m.line, Object.entries(m.fields ?? {}).filter(([, v]) => typeof v === "string" || typeof v === "number").slice(0, 3).map(([k, v]) => `${k}: ${v}`).join(" · ")).catch(() => {}); };
const TOTP_SECRET = "preview-two-step";
const TICKETS = More.ticketsOf(R.ui);
const pmac = async (x: string) => createHmac("sha256", "preview-tickets").update(x).digest("hex");
// Payments in the preview are test charges: priced the same way as the cloud server (never from the page),
// then the command runs and the charge is kept in a ledger only the owner can read. No card, no money.
const prices = pricesOf(R.ui), iap = iapOf(R.ui);
const DATA = process.env.PREVIEW_DATA ?? "";
// The records live in memory; a journal of every action that went through (and the test charges)
// is kept on disk and replayed at start, so a restart, or a new version of the app, keeps the data.
const JOURNAL = DATA ? DATA + "/journal.jsonl" : "", CHARGES = DATA ? DATA + "/charges.json" : "";
const charges: { id?: string; at: string; command: string; who: string; amount: number; currency: string; label: string; refunded?: boolean }[] = (() => { try { return CHARGES ? JSON.parse(fs.readFileSync(CHARGES, "utf8")) : []; } catch { return []; } })();
const saveCharges = () => { if (CHARGES) try { fs.writeFileSync(CHARGES, JSON.stringify(charges)); } catch {} };
const journal = (tag: string, fields: any, who: string) => { if (JOURNAL) try { fs.appendFileSync(JOURNAL, JSON.stringify({ tag, fields, who, at: Date.now() }) + "\n"); } catch {} };
// Roles: the owner assigns them by email on the Team screen; kept in /data when it is mounted.
const ROLES = rolesOf(R.ui), roleCmds = roleCmdsOf(R.ui), myRoles = myRoleFieldsOf(R.ui);
const FILES_DIR = process.env.PREVIEW_DATA ? process.env.PREVIEW_DATA + "/files" : "";
const UPLOAD_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };
const TEAM_FILE = process.env.PREVIEW_DATA ? process.env.PREVIEW_DATA + "/team.json" : "";
const team: Record<string, string[]> = (() => { try { return TEAM_FILE ? JSON.parse(fs.readFileSync(TEAM_FILE, "utf8")) : {}; } catch { return {}; } })();
const heldBy = (email?: string) => (email ? (team[email] ?? []).filter((r) => ROLES.includes(r)) : []);
// Brand images (from fal at build time) arrive as data URIs in rules.assets, served like the Worker does.
const assetFiles = new Map<string, { type: string; bytes: Buffer }>();
for (const [name, uri] of Object.entries<string>(R.assets ?? {})) { const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(uri ?? ""); if (m && /^[a-z]+$/.test(name)) assetFiles.set(name, { type: m[1], bytes: Buffer.from(m[2], "base64") }); }
const manifest = {
  shape, ui: R.ui ?? null, assets: Object.fromEntries([...assetFiles].map(([k, f]) => [k, `/assets/${k}?v=${f.bytes.length.toString(36)}${(f.bytes[f.bytes.length >> 1] ?? 0).toString(36)}${(f.bytes[f.bytes.length >> 2] ?? 0).toString(36)}`])), title: R.title ?? "App", signIn: R.ui?.signIn === true, ownerOnly: [...ownerCmds], roles: ROLES, roleOnly: Object.fromEntries([...roleCmds].map(([k, v]) => [k, [...v]])), prices: Object.fromEntries([...prices].map(([k, v]) => [k, { ...(v.from ? { column: v.from.column } : { amount: v.amount }), currency: v.currency, per: v.per, ...(v.every ? { every: v.every } : {}), ...(v.cart ? { cart: true } : {}) }])), testPay: true,
  iap: Object.fromEntries(iap),
  langs: More.appLangs(R.ui), nativePush: process.env.PREVIEW_PUSH === "1", sms: process.env.PREVIEW_SMS === "1" && !!R.ui?.signIn, invite: More.inviteOnly(R.ui), twoStep: R.ui?.signIn === true, tickets: More.ticketsOf(R.ui) ? { checkin: More.ticketsOf(R.ui)!.checkin } : null, codes: [...prices.values()].some((p) => !p.every),
  // Other accounts to sign in with: simulated here, so only when the tester asks (PREVIEW_SIGNIN_WITH=apple).
  signInWith: String(process.env.PREVIEW_SIGNIN_WITH ?? "").split(",").filter((x) => x === "apple" || x === "google"),
  // Where Google sign-in would start (simulated here only so the button shows; it goes nowhere real).
  ...(process.env.PREVIEW_SIGNIN_VIA ? { signInVia: process.env.PREVIEW_SIGNIN_VIA, signInPath: "/auth/via" } : {}),
  brief: R.brief ?? "", rules: R.rules ?? [], proof: R.proof ?? [],
  commands: commands.map((c: any) => ({ tag: c.tag ?? c.identifier, schema: Schema.toJsonSchemaDocument(c), rejects: (c.rejects ?? []).map((r: any) => r.identifier ?? r.name), events: (c.events ?? []).map((e: any) => e.identifier ?? e.name) })),
};
const handleOf = (email: string, name: string) => { const h = createHash("sha256").update(email).digest(); return `${name} (${String(((h[0] << 8) | h[1]) % 10000).padStart(4, "0")})`; };
// A native app (iPhone, Mac) sends the same simulated session as a bearer token instead of the cookie.
const personOf = (req: http.IncomingMessage) => { const m = /(?:^|;\s*)pv=([^;]+)/.exec(req.headers.cookie ?? "") ?? /^Bearer\s+([A-Za-z0-9_-]+)$/.exec(String(req.headers.authorization ?? "")); if (!m) return null;
  try { const s = JSON.parse(Buffer.from(m[1], "base64url").toString()); return { email: s.e, name: s.n, handle: handleOf(s.e, s.n), ...(s.t ? { twoStep: true } : {}) }; } catch { return null; } };
const tokenOf = (e: string, n: string, t = false) => Buffer.from(JSON.stringify({ e, n, ...(t ? { t: 1 } : {}) })).toString("base64url");
// The native smoke tests' address (engine/exact/translate.mjs testsFor) is let in, as sign-in here is simulated anyway.
const mayEnter = (email: string) => !INVITE || email === OWNER || email === "tester@example.test" || heldBy(email).length > 0 || (kv.invited ?? []).includes(email);
// The person every route acts for: invite-only and two-step applied, as the cloud server's who().
const who = (req: http.IncomingMessage) => { const p0: any = personOf(req); if (!p0) return null; if (!mayEnter(p0.email)) return null; if (!p0.twoStep && kv[`2fa:${p0.email}`]?.on) return null;
  if (!kv[`who:${p0.handle}`]) { kv[`who:${p0.handle}`] = { e: p0.email }; kvSave(); } return p0; };
const banner = `<div onclick="this.remove()" title="Tap to hide" style="position:fixed;top:calc(env(safe-area-inset-top) + 64px);right:8px;z-index:9999;max-width:min(320px,calc(100vw - 16px));background:#111;color:#fff;font:11.5px/1.35 system-ui;padding:6px 11px;border-radius:12px;opacity:.88;cursor:pointer">Local preview · built on this machine · sign-in simulated (owner: ${OWNER}) · tap to hide</div>
<script>{const f=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).includes("/auth/start")&&r.ok)setTimeout(()=>location.reload(),250);return r}}</script>`;
// Home-screen tags and manifest, as the Worker serves them.
const brandName = String(R.ui?.brand?.name || R.title || "App"), brandAccent = /^#[0-9a-f]{6}$/i.test(R.ui?.brand?.accent ?? "") ? R.ui.brand.accent : "#3499cc";
const homeIconUrl: string | null = (manifest.assets as any).icon ?? (manifest.assets as any).logo ?? null;
const htmlEsc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const shortName = brandName.length <= 14 ? brandName : brandName.split(/\s+/).reduce((a, w) => ((a + " " + w).trim().length <= 14 ? (a + " " + w).trim() : a), "") || brandName.slice(0, 14);
const webManifest = JSON.stringify({ name: brandName, short_name: shortName, start_url: "/", scope: "/", display: "standalone", background_color: "#ffffff", theme_color: brandAccent,
  icons: homeIconUrl ? [{ src: homeIconUrl, sizes: (manifest.assets as any).icon ? "512x512" : "any", type: (manifest.assets as any).icon ? "image/png" : assetFiles.get("logo")?.type ?? "image/svg+xml", purpose: "any" }] : [] });
const html = page.replace("<title>App</title>", `<title>${htmlEsc(brandName)}</title>`).replace("</head>",
  `<meta name="app-lang" content="${More.appLangs((rules as any).ui).join(",")}"><link rel="manifest" href="/app.webmanifest"><meta name="theme-color" content="${brandAccent}"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="${htmlEsc(shortName)}">${homeIconUrl ? `<link rel="apple-touch-icon" href="${homeIconUrl}"><link rel="icon" href="${homeIconUrl}">` : ""}</head>`).replace("</body>", banner + "</body>");
const send = (res: http.ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(code, { "content-type": typeof body === "string" ? "text/html; charset=utf-8" : "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body)); };
const bodyOf = async (req: http.IncomingMessage) => { let b = ""; for await (const c of req) b += c; try { return JSON.parse(b || "{}"); } catch { return {}; } };

// One command, free or priced (test charge), as the app's own routes would run it. A basket runs each line through here.
// Runs a command the server runs by itself (scheduled, follow-up, a membership's end): no person, the clock filled.
async function runSystem(tag: string, fields: any): Promise<{ ok: boolean; refused?: string; error?: string }> {
  const cmd = byTag.get(tag); if (!cmd) return { ok: false, error: "no such command" };
  return rt.runPromise(Effect.gen(function* () {
    const input: any = yield* Schema.decodeUnknownEffect(cmd)({ ...fields, ...More.nowFill(nowFields.get(tag), clock()), _tag: tag });
    const c: any = yield* AppApi.clientInProcess; const { _tag, ...f } = input;
    const receipt: any = yield* c[tag](f);
    if (Array.isArray(receipt?.events) && receipt.events.length === 0) return { ok: false, refused: "NothingChanged" };
    journal(tag, f, "system"); console.log(new Date().toISOString().slice(11, 19), tag, "system ok");
    return { ok: true };
  }).pipe(Effect.scoped, Effect.catch((e: any) => Effect.succeed({ ok: false, refused: String(e?._tag ?? e?.message ?? "failed") }))) as any);
}
const readList = (view: string, list: string): Promise<any[]> => rt.runPromise(Effect.gen(function* () { const c: any = yield* AppApi.clientInProcess; const st: any = yield* c[view].get(shape.views.find((v: any) => v.name === view)?.constKey ?? "all"); return Array.isArray(st?.[list]) ? st[list] : []; }).pipe(Effect.scoped, Effect.catch(() => Effect.succeed([]))) as any);
const fieldNames = new Map(manifest.commands.map((c) => [c.tag, More.fieldNamesOf(c.schema)]));
const cancelKeys = new Map([...cancels].map(([c, x]) => [c, More.sharedFields(fieldNames.get(c) ?? [], fieldNames.get(x.of) ?? [], [...(nowFields.get(c) ?? []), ...(nowFields.get(x.of) ?? [])])]));
// What follows an action that went through, as the cloud server's after(): reminder, cancel and refund, follow-up.
async function after(tag: string, fields: any, email: string, paid?: { pay: string; amount: number }) {
  for (const [c, x] of cancels) if (x.of === tag && x.refund && paid) { kv[`paid:${await More.matchKey(tag, cancelKeys.get(c) ?? [], fields)}`] = { ...paid, email }; }
  const rm = reminds.get(tag);
  if (rm && email) { const key = await More.matchKey(tag, Object.keys(rm.match), fields); kv.reminders = kv.reminders ?? [];
    if (!kv.reminders.some((x: any) => x.k === key && x.e === email)) kv.reminders.push({ k: key, c: tag, e: email, l: "en", f: Object.fromEntries(Object.keys(rm.match).map((m) => [m, fields[m]])) }); }
  const cx = cancels.get(tag);
  if (cx) {
    const shared = cancelKeys.get(tag) ?? [];
    if (reminds.get(cx.of) && email) kv.reminders = (kv.reminders ?? []).filter((x: any) => !(x.c === cx.of && x.e === email && shared.every((f) => !(f in x.f) || String(x.f[f]) === String(fields[f]))));
    if (cx.refund) { const k = `paid:${await More.matchKey(cx.of, shared, fields)}`, ref = kv[k];
      const back = ref ? More.refundBack(Number(ref.amount), cx) : 0;
      if (ref && back > 0) { const c: any = charges.find((x) => x.id === ref.pay); if (c && !c.refunded) { c.refunded = true; c.refundedAmount = back; saveCharges(); mailOut({ to: ref.email || email, line: "Your payment was refunded", fields: { ...fields, refunded: (back / 100).toFixed(2) } }); } delete kv[k]; } }
  }
  const th = thens.get(tag);
  if (th) { const row = More.firstMatch(await readList(th.view, th.list), th.match, fields);
    if (row) { const f = More.fillFrom(row, th.fill), out = await runSystem(th.command, f);
      if (out.ok && th.tell && row[th.tell] != null) { const to = kv[`who:${String(row[th.tell])}`]; if (to?.e) mailOut({ to: to.e, line: th.line || "There is news about your booking", fields: f });
        const of = cancels.get(tag)?.of, rmx = of ? reminds.get(of) : undefined;
        if (to?.e && of && rmx) { const key = await More.matchKey(of, Object.keys(rmx.match), f); kv.reminders = kv.reminders ?? []; if (!kv.reminders.some((x: any) => x.k === key && x.e === to.e)) kv.reminders.push({ k: key, c: of, e: to.e, l: "en", f: Object.fromEntries(Object.keys(rmx.match).map((m) => [m, (f as any)[m]])) }); } } } }
  kvSave();
}
// One quarter hour of the cloud server's timer: scheduled actions, then reminders. The owner can run it at any time.
async function tick(at: number) {
  const ran: string[] = [];
  for (let i = 0; i < schedules.length; i++) {
    const s = schedules[i]!, period = More.periodOf(s, at), pk = `sched:${i}:${s.command}`;
    if (kv[pk] === period) continue; kv[pk] = period;
    if (!s.rows) { const r = await runSystem(s.command, {}); ran.push(`${s.command} ${r.ok ? "ok" : r.refused}`); continue; }
    for (const row of (await readList(s.rows.view, s.rows.list)).slice(0, 500)) {
      const f = More.fillFrom(row, s.rows.fill);
      if (s.rows.due) { const t = Number(row?.[s.rows.due.column]); if (!Number.isFinite(t) || at < t - s.rows.due.before) continue;
        const k = `ran:${await More.matchKey(s.command, Object.keys(f), f)}`; if (kv[k]) continue; kv[k] = 1; }
      const r = await runSystem(s.command, f); ran.push(`${s.command} ${r.ok ? "ok" : r.refused}`);
    }
  }
  const keep: any[] = [], lists = new Map<string, any[]>();
  for (const x of kv.reminders ?? []) { const rm = reminds.get(x.c); if (!rm) continue; const lk = `${rm.view}/${rm.list}`; if (!lists.has(lk)) lists.set(lk, await readList(rm.view, rm.list));
    const row = More.rowFor(lists.get(lk)!, rm.match, x.f), d = More.reminderDue(row, rm, at);
    if (d === "wait") keep.push(x); else if (d === "send") { mailOut({ to: x.e, line: rm.line, fields: row }); ran.push(`remind ${x.e}`); } }
  kv.reminders = keep; kvSave();
  return ran;
}
setInterval(() => { if (schedules.length || reminds.size) tick(clock()).catch(() => {}); }, 60_000);
async function runOne(tag: string, paying: boolean, person: any, body0: any): Promise<{ code: number; body: any }> {
      const body = normalized(body0, normFields.get(tag));
      const cmd = byTag.get(tag); if (!cmd) return { code: 404, body: { error: "no such command" } };
      const price = prices.get(tag);
      if (paying && !price) return { code: 404, body: { error: "this action has no price" } };
      if (manifest.signIn && !person) return { code: 401, body: { ok: false, error: "sign_in" } };
      if (ownerCmds.has(tag) && person?.email !== OWNER) return { code: 403, body: { ok: false, error: "owner_only" } };
      if (!paying && price) return { code: 402, body: { ok: false, error: "pay first" } };
      if ((ownerCmds.has(tag) || roleCmds.has(tag)) && kv.settings?.twoStepStaff && !person?.twoStep) return { code: 403, body: { ok: false, error: "two_step_required" } };
      const rg = roleGate(tag, body, roleCmds, myRoles, heldBy(person?.email), person?.email === OWNER, ROLES);
      if (!rg.ok) return { code: 403, body: { ok: false, error: rg.error } };
      const mine = { ...(person ? Object.fromEntries((meFields.get(tag) ?? []).map((f: string) => [f, person.handle])) : {}), ...rg.fill, ...More.nowFill(nowFields.get(tag), clock()) };
      for (const sm of seatMaps.get(tag) ?? []) { const v = { ...body, ...mine }[sm.field];
        if (!More.seatValid(sm, v)) return { code: 409, body: { ok: false, error: "no_such_seat" } };
        if (More.seatsTaken(sm, await readList(sm.view, sm.list), { ...body, ...mine }).includes(String(v).toUpperCase())) return { code: 409, body: { ok: false, error: "seat_taken" } }; }
      // A repeating form: the same action for each week (or day), each with its own id.
      const rp = repeats.get(tag);
      if (rp && !paying && body?._repeat != null && Number(body._repeat) !== 1) {
        const { _repeat, ...rest } = body; const series = More.expandRepeat(rp, { ...rest, ...mine }, _repeat);
        if (!series) return { code: 400, body: { ok: false, error: "invalid" } };
        let made = 0; const skipped: string[] = [];
        for (const one of series) { const r: any = await rt.runPromise(Effect.gen(function* () { const input: any = yield* Schema.decodeUnknownEffect(cmd)({ ...one, _tag: tag }); const c: any = yield* AppApi.clientInProcess; const { _tag, ...f } = input; yield* c[tag](f); journal(tag, f, person?.handle ?? "-"); return "ok"; }).pipe(Effect.scoped, Effect.catch((e: any) => Effect.succeed(String(e?._tag ?? "failed")))) as any);
          if (r === "ok") made++; else skipped.push(r); }
        console.log(new Date().toISOString().slice(11, 19), tag, `repeat made ${made}`);
        return { code: 200, body: made > 0 ? { ok: true, made, skipped } : { ok: false, refused: skipped[0] ?? "failed" } };
      }
      let amount = 0, label = "", code: string | undefined, codeOff = 0;
      if (price) {
        const { _tag: _t, lang: _l, ...input } = { ...body, ...mine } as any;
        amount = price.amount; label = price.label;
        if (price.from) { const from = price.from;
          const readState = (): Promise<any> => rt.runPromise(Effect.gen(function* () { const c: any = yield* AppApi.clientInProcess; return yield* c[from.view].get(shape.views.find((v: any) => v.name === from.view)?.constKey ?? "all"); }).pipe(Effect.scoped, Effect.catch(() => Effect.succeed(null))) as any);
          let state: any = await readState();
          const findRow = (st: any) => (st?.[from.list] ?? []).find((r: any) => Object.entries(from.fill).every(([field, col]) => String(r?.[col]) === String(input[field])));
          let row = findRow(state);
          // Lists catch up a moment after each change: give a just-made row (an item, a sibling's family row) a few tries.
          for (let i = 0; i < 4 && !row; i++) { await new Promise((r) => setTimeout(r, 450)); state = await readState(); row = findRow(state); }
          if (from.lookup && !row) amount = price.amount; // no matching row: the ordinary price
          else { amount = Math.round(Number(row?.[from.column] ?? 0));
            if (!row || !(amount >= 100 && amount <= 500000)) return { code: 400, body: { ok: false, error: "this has no price" } }; }
          const nm = from.lookup ? null : ["title", "name", "item", "product"].map((k) => row?.[k]).find((v: any) => typeof v === "string" && v.trim()); if (nm) label = String(nm).trim().slice(0, 80); }
        if (price.per) { const n = unitsOf(price.per, input); if (!n) return { code: 400, body: { ok: false, error: "please check this" } };
          amount *= n; label = `${label} × ${n}${price.per.days ? (n === 1 ? " day" : " days") : ""}`; if (amount > 2_000_000) return { code: 400, body: { ok: false, error: "please check this" } }; }
        // A discount code, checked as the cloud server checks it.
        if (body?.code) {
          if (price.every) return { code: 400, body: { ok: false, error: "code_not_for_membership" } };
          const d = More.discount(kv.codes ?? [], body.code, amount, clock());
          if (d && !d.ok) return { code: 400, body: { ok: false, error: d.error } };
          if (d?.ok) { code = d.code; codeOff = d.off; amount -= d.off; label = `${label} (${d.code})`.slice(0, 80); if (amount < 50) amount = 0; }
        }
      }
      const { code: _code, ...plain } = body ?? {};
      const out: any = await rt.runPromise(Effect.gen(function* () {
        const input: any = yield* Schema.decodeUnknownEffect(cmd)({ ...plain, ...mine, _tag: tag });
        const c: any = yield* AppApi.clientInProcess; const { _tag, ...fields } = input;
        const receipt: any = yield* c[tag](fields);
        if (!(Array.isArray(receipt?.events) && receipt.events.length === 0)) journal(tag, fields, person?.handle ?? "-");
        return { code: 200, body: { ok: true, reply: receipt?.reply ?? null } as any, fields };
      }).pipe(Effect.scoped, Effect.catch((e: any) => Effect.succeed(e && typeof e._tag === "string" && manifest.commands.some((c) => c.rejects.includes(e._tag))
        ? { code: 200, body: { ok: false, refused: e._tag, fields: { ...e } } } : { code: 400, body: { ok: false, error: /Schema|Expected/.test(String(e?._tag ?? e?.message)) ? "invalid" : "failed" } }))) as any);
      // A refused command charges nothing: the test charge is kept only when the command went through.
      let paid: { pay: string; amount: number } | undefined;
      if (price && out.body.ok) { const id = randomUUID().replace(/-/g, ""); saveLater(); charges.push({ id, at: new Date().toISOString(), command: tag, who: person?.handle ?? "-", amount, currency: price.currency, label, ...(price.every ? { every: price.every, email: person?.email ?? "", input: out.fields } : {}) } as any); out.body.paid = { amount, currency: price.currency, label, test: true, ...(price.every ? { every: price.every } : {}), ...(amount === 0 ? { free: true } : {}) }; if (amount > 0 && !price.every) paid = { pay: id, amount };
        if (code) { const c = (kv.codes ?? []).find((x: any) => x.code === code); if (c) { c.used = (c.used ?? 0) + 1; if (c.balance != null) c.balance = Math.max(0, c.balance - codeOff); kvSave(); } } }
      if (out.body.ok && out.fields) await after(tag, out.fields, person?.email ?? "", paid);
      delete out.fields;
      console.log(new Date().toISOString().slice(11, 19), tag, person?.handle ?? "-", out.body.ok ? (price ? `ok paid ${amount}` : "ok") : out.body.refused ?? out.body.error);
      return out;
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost"), p = url.pathname;
  // Exact's web test runner serves the native app's screens from another local origin.
  res.setHeader("access-control-allow-origin", "*"); res.setHeader("access-control-allow-headers", "authorization, content-type"); res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  try {
    if ((p === "/" || p === "/rules" || p === "/embed") && req.method === "GET") return send(res, 200, html);
    if (p === "/app.webmanifest" && req.method === "GET") { res.writeHead(200, { "content-type": "application/manifest+json" }); return res.end(webManifest); }
    if (p === "/manifest.json") return send(res, 200, manifest);
    const fm = p.match(/^\/fonts\/([a-z0-9-]+\.woff2)$/);
    if (fm && Object.hasOwn(fonts, fm[1])) { res.writeHead(200, { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" }); return res.end(Buffer.from(fonts[fm[1]]!, "base64")); }
    const a = p.match(/^\/assets\/([a-z]+)$/);
    if (a && assetFiles.has(a[1])) { const f = assetFiles.get(a[1])!; res.writeHead(200, { "content-type": f.type, "cache-control": "public, max-age=86400" }); return res.end(f.bytes); }
    // Uploads (photos and documents on forms): kept in the preview's writable /data, served at /files/.
    // The cloud app sends them to Choony's file store instead.
    if (p === "/api/upload" && req.method === "POST") {
      if (!FILES_DIR) return send(res, 404, { error: "uploads are off" });
      if (manifest.signIn && !who(req)) return send(res, 401, { ok: false, error: "sign_in" });
      const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      const ext = UPLOAD_TYPES[type];
      if (!ext) return send(res, 415, { error: "photos (JPEG, PNG, WebP, GIF) or PDF only" });
      const chunks: Buffer[] = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 10 * 1024 * 1024) return send(res, 413, { error: "files up to 10 MB" }); chunks.push(c as Buffer); }
      if (!size) return send(res, 400, { error: "empty file" });
      // As Choony's file store does: the bytes must be what the type says (an iPhone HEIC sent as JPEG is refused).
      const buf = Buffer.concat(chunks), head = buf.subarray(0, 12);
      const looks = ext === "jpg" ? head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff : ext === "png" ? head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
        : ext === "gif" ? head.subarray(0, 4).toString("latin1") === "GIF8" : ext === "webp" ? head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP" : head.subarray(0, 4).toString("latin1") === "%PDF";
      if (!looks) return send(res, 415, { error: "photos (JPEG, PNG, WebP, GIF) or PDF only" });
      const name = `${randomUUID().replace(/-/g, "")}.${ext}`;
      fs.mkdirSync(FILES_DIR, { recursive: true }); fs.writeFileSync(`${FILES_DIR}/${name}`, buf);
      // The same answer as the hosted file store: an address, its type and size (no "ok").
      return send(res, 200, { url: `/files/${name}`, type, size });
    }
    const fl = p.match(/^\/files\/([a-f0-9]{32}\.(jpg|png|webp|gif|pdf))$/);
    if (fl && req.method === "GET" && FILES_DIR && fs.existsSync(`${FILES_DIR}/${fl[1]}`)) {
      res.writeHead(200, { "content-type": Object.entries(UPLOAD_TYPES).find(([, e]) => e === fl[2])![0], "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "sandbox" });
      return res.end(fs.readFileSync(`${FILES_DIR}/${fl[1]}`));
    }
    if (p === "/auth/me") { const raw: any = personOf(req);
      if (raw && !mayEnter(raw.email)) return send(res, 200, { signedIn: false, error: "not_invited" });
      if (raw && !raw.twoStep && kv[`2fa:${raw.email}`]?.on) return send(res, 200, { signedIn: false, twoStep: "needed", name: raw.name });
      const me = who(req); return send(res, 200, me ? { signedIn: true, name: me.name, handle: me.handle, email: me.email, owner: me.email === OWNER, roles: heldBy(me.email), twoStep: !!kv[`2fa:${me.email}`]?.on, twoStepStaff: kv.settings?.twoStepStaff === true } : { signedIn: false }); }
    // Tickets, check-in and calendars, as the cloud server serves them.
    const base = `http://${req.headers.host}`;
    const tk = p.match(/^\/t\/([A-Za-z0-9]{10})$/);
    if (tk) return send(res, 302, {}, { location: `/?ticket=${More.cleanTicket(tk[1])}` });
    if (p === "/api/seats" && req.method === "GET") { const q = new URL(req.url ?? "/", "http://x").searchParams, sm = (seatMaps.get(q.get("c") ?? "") ?? []).find((x) => x.field === q.get("f"));
      if (!sm) return send(res, 404, { ok: false, error: "no such seat map" });
      return send(res, 200, { ok: true, taken: More.seatsTaken(sm, await readList(sm.view, sm.list), Object.fromEntries(Object.values(sm.match).map((f) => [f, q.get(f) ?? ""]))) }); }
    if (TICKETS && (p === "/api/tickets" || p === "/api/checkins" || p === "/api/checkin" || p.startsWith("/api/ticket/") || p.startsWith("/api/calendar/"))) {
      const rows = await readList(TICKETS.view, TICKETS.list), events = TICKETS.event ? await readList(TICKETS.event.view, TICKETS.event.list) : [];
      const all = await Promise.all(rows.map(async (r: any) => ({ code: await More.ticketCode(pmac, TICKETS, r), ...More.ticketView(TICKETS, r, events) })));
      const staff = (me: any) => !!me && (me.email === OWNER || TICKETS.checkin.some((r) => heldBy(me.email).includes(r)));
      const withIn = (x: any) => ({ ...x, admitted: kv[`in:${x.code}`]?.at ?? null });
      if (p === "/api/tickets") { const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" });
        const feed = (await pmac(`cal|${me.email}`)).slice(0, 32); kv[`cal:${feed}`] = { h: me.handle }; kvSave();
        return send(res, 200, { ok: true, tickets: all.filter((x) => x.who === me.handle).map(withIn).sort((a, b) => (a.at ?? 0) - (b.at ?? 0)), calendar: `${base}/api/calendar/${feed}.ics` }); }
      if (p === "/api/checkins") { const me = who(req); if (!staff(me)) return send(res, me ? 403 : 401, { ok: false, error: me ? "owner_only" : "sign_in" }); return send(res, 200, { ok: true, tickets: all.map(withIn) }); }
      if (p === "/api/checkin" && req.method === "POST") { const me = who(req); if (!staff(me)) return send(res, me ? 403 : 401, { ok: false, error: me ? "owner_only" : "sign_in" });
        const b: any = await bodyOf(req), code = More.cleanTicket(String(b.code ?? "").replace(/^.*\/t\//, "")), t = all.find((x) => x.code === code);
        if (!t) return send(res, 404, { ok: false, error: "not_a_ticket" });
        if (kv[`in:${code}`]) return send(res, 409, { ok: false, error: "already_in", at: kv[`in:${code}`].at, title: t.title, who: t.who, count: t.count });
        kv[`in:${code}`] = { at: clock(), by: me!.handle }; kvSave(); return send(res, 200, { ok: true, title: t.title, who: t.who, count: t.count, at: clock() }); }
      const tq = p.match(/^\/api\/ticket\/([A-Za-z0-9]{10})(\.png|\.svg|\.ics)?$/);
      if (tq) { const code = More.cleanTicket(tq[1]), t = all.find((x) => x.code === code);
        if (tq[2] === ".png") { res.writeHead(200, { "content-type": "image/png" }); return res.end(Buffer.from(await qrPng(`${base}/t/${code}`))); }
        if (tq[2] === ".svg") { res.writeHead(200, { "content-type": "image/svg+xml" }); return res.end(qrSvg(`${base}/t/${code}`)); }
        if (tq[2] === ".ics") { if (!t || t.at == null) return send(res, 404, { ok: false, error: "no_ticket" }); res.writeHead(200, { "content-type": "text/calendar; charset=utf-8" }); return res.end(More.ics(brandName, [{ uid: code, title: t.title || brandName, at: t.at, end: t.end!, url: `${base}/t/${code}` }])); }
        return send(res, 200, t ? { ok: true, valid: true, code, title: t.title, at: t.at, who: t.who, count: t.count, admitted: kv[`in:${code}`]?.at ?? null } : { ok: true, valid: false }); }
      const cal = p.match(/^\/api\/calendar\/([a-f0-9]{32})\.ics$/);
      if (cal) { const f = kv[`cal:${cal[1]}`]; if (!f) return send(res, 404, { ok: false, error: "no_calendar" }); res.writeHead(200, { "content-type": "text/calendar; charset=utf-8" });
        return res.end(More.ics(brandName, all.filter((x) => x.who === f.h && x.at != null).map((x) => ({ uid: x.code, title: x.title || brandName, at: x.at!, end: x.end!, url: `${base}/t/${x.code}` })))); }
    }
    if (p === "/sw.js") { res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" }); return res.end(`self.addEventListener("push", (e) => e.waitUntil(fetch("/api/push/inbox", { credentials: "include" }).then((r) => r.json()).catch(() => ({ items: [] })).then((j) => { const items = (j && j.items) || []; if (!items.length) return self.registration.showNotification(${JSON.stringify(brandName)}, { body: "", tag: "app" }); return Promise.all(items.map((x) => self.registration.showNotification(x.title, { body: x.body, tag: x.id, data: { url: "/" } }))); })));\nself.addEventListener("notificationclick", (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: "window" }).then((ws) => ws.length ? ws[0].focus() : self.clients.openWindow("/"))); });`); }
    if (p === "/api/push" && manifest.signIn) {
      if (req.method === "GET") { if (!kv.vapid) { kv.vapid = await More.newVapid(); kvSave(); } const me0 = who(req), c0 = me0 ? kv[`push:${me0.email}`] ?? {} : null;
        return send(res, 200, { ok: true, publicKey: More.vapidPublic(kv.vapid), ...(c0 ? { mine: { web: (c0.web ?? []).map((x: any) => x.endpoint), apns: (c0.apns ?? []).map((x: any) => x.t), fcm: (c0.fcm ?? []).map((x: any) => x.t) } } : {}) }); }
      const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" });
      const b: any = await bodyOf(req), k = `push:${me.email}`, cur = kv[k] ?? { web: [], expo: [] };
      if (b.off === true) { cur.web = cur.web.filter((s: any) => s.endpoint !== b.endpoint); cur.apns = (cur.apns ?? []).filter((x: any) => x.t !== String(b.apns?.token ?? "").toLowerCase()); cur.fcm = (cur.fcm ?? []).filter((x: any) => x.t !== String(b.android?.token ?? "")); kv[k] = cur; kvSave(); return send(res, 200, { ok: true }); }
      const sub = b.web ? More.cleanSubscription(b.web) : null;
      const apns = b.apns ? More.cleanApns(b.apns, bundleIdsOf(R.ui)) : null, fcm = b.android ? More.cleanFcm(b.android, bundleIdsOf(R.ui)) : null;
      if (sub) cur.web = [...cur.web.filter((s: any) => s.endpoint !== sub.endpoint), sub].slice(-5); else if (More.isExpoToken(b.expo)) cur.expo = [...(cur.expo ?? []), b.expo].slice(-5); else if (apns) cur.apns = [...(cur.apns ?? []).filter((x: any) => x.t !== apns.t), apns].slice(-5); else if (fcm) cur.fcm = [...(cur.fcm ?? []).filter((x: any) => x.t !== fcm.t), fcm].slice(-5); else return send(res, 400, { ok: false, error: "bad_subscription" });
      kv[k] = cur; kvSave(); return send(res, 200, { ok: true, devices: cur.web.length + (cur.expo?.length ?? 0) + (cur.apns?.length ?? 0) }); }
    if (p === "/api/sms") { const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" }); const k = `sms:${me.email}`;
      if (req.method === "GET") return send(res, 200, { ok: true, on: process.env.PREVIEW_SMS === "1", phone: kv[k]?.phone ?? "" });
      const b: any = await bodyOf(req); if (b.phone === "" || b.off === true) { delete kv[k]; kvSave(); return send(res, 200, { ok: true, phone: "" }); }
      const phone = More.cleanPhone(b.phone); if (!phone) return send(res, 400, { ok: false, error: "bad_number" });
      kv[k] = { phone, at: clock() }; kvSave(); return send(res, 200, { ok: true, phone }); }
    if (p === "/api/push/inbox") { const me = who(req); if (!me) return send(res, 200, { ok: true, items: [] }); const items = kv[`inbox:${me.email}`] ?? []; kv[`inbox:${me.email}`] = []; kvSave(); return send(res, 200, { ok: true, items }); }
    if (p === "/auth/via" && req.method === "GET") { const q = new URL(req.url ?? "/", "http://x").searchParams, o = new URLSearchParams(); for (const k of ["provider", "client", "state", "lang", "ret"]) { const v = q.get(k); if (v != null) o.set(k, v); }
      if (!process.env.PREVIEW_SIGNIN_VIA) return send(res, 404, { ok: false, error: "not_offered" }); res.writeHead(302, { location: `${process.env.PREVIEW_SIGNIN_VIA}&${o}` }); return res.end(); }
    if (p === "/auth/nonce" && req.method === "POST") return send(res, 200, { ok: true, nonce: `${Math.floor(clock() / 1000) + 600}.${randomUUID().slice(0, 8)}.preview` });
    // Sign in with Apple, simulated: the preview cannot reach Apple, so a token "preview:<email>" stands for a checked one.
    if (p === "/auth/apple" && req.method === "POST") { const b: any = await bodyOf(req); const m = /^preview:([^@\s]+@[^@\s]+\.[^@\s]+)$/.exec(String(b.token ?? ""));
      if (!m) return send(res, 400, { ok: false, error: "not_verified" }); const e = m[1]!.toLowerCase(); if (!mayEnter(e)) return send(res, 403, { ok: false, error: "not_invited" });
      return send(res, 200, { ok: true, token: tokenOf(e, String(b.name ?? "").trim().slice(0, 40) || e.split("@")[0]!) }); }
    // Passkeys, checked for real (WebAuthn) as on the cloud server; the address is this preview's host.
    if (p.startsWith("/auth/passkey/") && req.method === "POST") { const b: any = await bodyOf(req);
      const host = String(req.headers.host ?? "localhost"), rpId = host.replace(/:\d+$/, ""), origins = [`http://${host}`, `https://${host}`];
      const spent = (c: string) => { if (!c || !kv[`pkc:${c}`]) return false; delete kv[`pkc:${c}`]; return true; };
      const challenge = () => { const c = randomUUID(); kv[`pkc:${c}`] = 1; kvSave(); return c; };
      if (p === "/auth/passkey/options") return send(res, 200, { ok: true, challenge: challenge(), rpId });
      if (p === "/auth/passkey/login") { const id = String(b?.credential?.id ?? ""), key = kv[`pk:${id}`];
        if (!key) return send(res, 400, { ok: false, error: "unknown_passkey" });
        if (!spent(String(b?.challenge ?? ""))) return send(res, 400, { ok: false, error: "expired" });
        const r = await More.passkeyAssert(b.credential, key, { challenge: More.b64urlText(String(b.challenge)), origins, rpId });
        if (!r) return send(res, 400, { ok: false, error: "not_verified" });
        kv[`pk:${id}`] = { ...key, counter: r.counter, used: clock() }; kvSave();
        if (!mayEnter(key.email)) return send(res, 403, { ok: false, error: "not_invited" });
        const token = tokenOf(key.email, key.name, true);
        return send(res, 200, { ok: true, ...(b?.client === "native" ? { token } : {}) }, { "set-cookie": `pv=${token}; Path=/; HttpOnly; SameSite=Lax` }); }
      const raw: any = personOf(req);
      if (!raw || (kv[`2fa:${raw.email}`]?.on && !raw.twoStep)) return send(res, 401, { ok: false, error: "sign_in" });
      const email = String(raw.email).toLowerCase(), mine: string[] = kv[`pks:${email}`] ?? [];
      if (p === "/auth/passkey/new") return send(res, 200, { ok: true, challenge: challenge(), rp: { id: rpId, name: brandName }, user: { id: await More.passkeyUser(email), name: email, displayName: String(raw.name || email) }, exclude: mine });
      if (p === "/auth/passkey/add") { if (mine.length >= 10) return send(res, 400, { ok: false, error: "too_many" });
        if (!spent(String(b?.challenge ?? ""))) return send(res, 400, { ok: false, error: "expired" });
        const k = await More.passkeyRegister(b?.credential, { challenge: More.b64urlText(String(b.challenge)), origins, rpId });
        if (!k) return send(res, 400, { ok: false, error: "not_verified" });
        if (kv[`pk:${k.id}`]) return send(res, 400, { ok: false, error: "already_added" });
        kv[`pk:${k.id}`] = { ...k, email, name: String(raw.name ?? ""), at: clock(), label: String(b?.label ?? "").slice(0, 60) }; kv[`pks:${email}`] = [...mine, k.id]; kvSave();
        return send(res, 200, { ok: true, count: mine.length + 1 }); }
      if (p === "/auth/passkey/list") return send(res, 200, { ok: true, passkeys: mine.map((id) => kv[`pk:${id}`]).filter(Boolean).map((k: any) => ({ id: k.id, at: k.at, used: k.used ?? null, label: k.label || "" })) });
      if (p === "/auth/passkey/remove") { const id = String(b?.id ?? ""); if (!mine.includes(id)) return send(res, 404, { ok: false, error: "not_yours" });
        delete kv[`pk:${id}`]; kv[`pks:${email}`] = mine.filter((x) => x !== id); kvSave(); return send(res, 200, { ok: true }); }
      return send(res, 404, { ok: false, error: "no such route" }); }
    // Two-step sign-in with an authenticator app: real six-digit codes (RFC 6238), as on the cloud server.
    if (p.startsWith("/auth/2fa/") && req.method === "POST") { const b: any = await bodyOf(req); const raw: any = personOf(req);
      if (!raw) return send(res, 401, { ok: false, error: "sign_in" });
      const email = raw.email, cur = kv[`2fa:${email}`] ?? {};
      const check = async (n: string) => More.totpCheck(await More.totpSecret(TOTP_SECRET, email, n), b.code, clock());
      const reply = (t: boolean, extra: any = {}) => { const token = tokenOf(email, raw.name, t); return send(res, 200, { ok: true, token, ...extra }, { "set-cookie": `pv=${token}; Path=/; HttpOnly; SameSite=Lax` }); };
      const once = (step: number) => { const k = `2fa-used:${email}:${step}`; if (kv[k]) return false; kv[k] = 1; return true; };
      if (p === "/auth/2fa/verify") { if (!cur.on) return send(res, 400, { ok: false, error: "not_on" }); const st = await check(cur.n); if (st == null || !once(st)) return send(res, 400, { ok: false, error: "bad_code" }); return reply(true); }
      if (cur.on && !raw.twoStep) return send(res, 401, { ok: false, error: "sign_in" });
      if (p === "/auth/2fa/setup") { const n = randomUUID().replace(/-/g, ""); kv[`2fa:${email}`] = { ...cur, p: n }; kvSave(); const sb = await More.totpSecret(TOTP_SECRET, email, n);
        return send(res, 200, { ok: true, uri: More.otpauth(brandName, email, sb), secret: More.base32(sb) }); }
      if (p === "/auth/2fa/confirm") { if (!cur.p) return send(res, 400, { ok: false, error: "setup_first" }); const st = await check(cur.p); if (st == null || !once(st)) return send(res, 400, { ok: false, error: "bad_code" });
        kv[`2fa:${email}`] = { on: true, n: cur.p }; kvSave(); return reply(true, { on: true }); }
      if (p === "/auth/2fa/off") { if (!cur.on) return send(res, 200, { ok: true, on: false }); const st = await check(cur.n); if (st == null || !once(st)) return send(res, 400, { ok: false, error: "bad_code" });
        delete kv[`2fa:${email}`]; kvSave(); return reply(false, { on: false }); }
      return send(res, 404, { ok: false, error: "no such route" }); }
    // Gift cards, in test mode: bought at once (a test charge), the code made and "emailed" to the outbox.
    if (p === "/api/gift" && prices.size) { const g = kv.settings?.gift ?? {}, amounts = More.giftAmounts(g.amounts), cur = String([...prices.values()][0]?.currency ?? "cad");
      if (req.method === "GET") return send(res, 200, { ok: true, on: g.on === true && amounts.length > 0, amounts, currency: cur });
      if (!(g.on === true && amounts.length)) return send(res, 404, { ok: false, error: "no_gift_cards" });
      const me = who(req); if (manifest.signIn && !me) return send(res, 401, { ok: false, error: "sign_in" });
      const b: any = await bodyOf(req), cents = Math.round(Number(b.amount)), to = String(b.to ?? "").trim().toLowerCase();
      if (!amounts.includes(cents)) return send(res, 400, { ok: false, error: "bad_amount" });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return send(res, 400, { ok: false, error: "bad_email" });
      const code = More.giftCode(); kv.codes = kv.codes ?? []; kv.codes.push({ code, cents, balance: cents, gift: true, used: 0, from: String(b.from ?? me?.name ?? "") }); kvSave();
      charges.push({ id: randomUUID().replace(/-/g, ""), at: new Date().toISOString(), command: "__gift", who: me?.handle ?? "-", amount: cents, currency: cur, label: "Gift card" }); saveCharges();
      mailOut({ to, line: `A gift card for ${brandName}`, fields: { code, amount: (cents / 100).toFixed(2), ...(b.message ? { body: String(b.message) } : {}) } });
      return send(res, 200, { ok: true, paid: { amount: cents, currency: cur, label: "Gift card", test: true } }); }
    // A member manages their membership on Stripe's page in the cloud app; here, a note that it is test mode.
    if (p === "/api/membership" && req.method === "POST") { const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" });
      const mem = charges.find((c: any) => c.every && c.email === me.email && !c.ended); return mem ? send(res, 200, { ok: true, test: true, url: "/?membership=test" }) : send(res, 404, { ok: false, error: "no_membership" }); }
    if (p === "/api/team") { const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" }); if (me.email !== OWNER) return send(res, 403, { ok: false, error: "owner_only" });
      if (req.method === "POST") { const b = await bodyOf(req); const e = String(b.email ?? "").trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return send(res, 400, { ok: false, error: "bad_email" });
        const rs = (Array.isArray(b.roles) ? b.roles : []).filter((r: unknown) => typeof r === "string" && ROLES.includes(r)); if (rs.length) team[e] = rs; else delete team[e];
        if (TEAM_FILE) try { fs.writeFileSync(TEAM_FILE, JSON.stringify(team)); } catch {} }
      return send(res, 200, { ok: true, roles: ROLES, team: Object.entries(team).map(([email, roles]) => ({ email, roles })) }); }
    if (p === "/auth/start" && req.method === "POST") { const b = await bodyOf(req); const e = String(b.email ?? "").trim().toLowerCase(), n = String(b.name ?? "").trim().slice(0, 40);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return send(res, 400, { ok: false, error: "bad_email" }); if (!n) return send(res, 400, { ok: false, error: "bad_name" });
      if (!mayEnter(e)) return send(res, 403, { ok: false, error: "not_invited" });
      // A native app gets a code by email on the real server; here sign-in is simulated, so no email goes out.
      if (b.client === "native") return send(res, 200, { ok: true });
      return send(res, 200, { ok: true }, { "set-cookie": `pv=${Buffer.from(JSON.stringify({ e, n })).toString("base64url")}; Path=/; HttpOnly; SameSite=Lax` }); }
    // Simulated: any well-formed eight-character code signs the person in.
    if (p === "/auth/code" && req.method === "POST") { const b = await bodyOf(req); const e = String(b.email ?? "").trim().toLowerCase(), n = String(b.name ?? "").trim().slice(0, 40), c = String(b.code ?? "").replace(/[\s-]+/g, "").toUpperCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || !n || !/^[A-Z2-9]{8}$/.test(c)) return send(res, 400, { ok: false, error: "bad_code" });
      if (!mayEnter(e)) return send(res, 403, { ok: false, error: "not_invited" });
      return send(res, 200, { ok: true, token: Buffer.from(JSON.stringify({ e, n })).toString("base64url") }); }
    // The phone app's hand-off to the web page (simulated like the rest of sign-in: the link carries the session).
    if (p === "/auth/handoff" && req.method === "POST") { const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" });
      return send(res, 200, { ok: true, path: `/auth/enter?h=${tokenOf(me.email, me.name, !!me.twoStep)}` }); }
    if (p === "/auth/enter") { const h = String(new URL(req.url ?? "/", "http://x").searchParams.get("h") ?? ""); if (!/^[A-Za-z0-9_-]+$/.test(h)) return send(res, 302, {}, { location: "/?signin=expired" });
      return send(res, 302, {}, { location: "/", "set-cookie": `pv=${h}; Path=/; HttpOnly; SameSite=Lax` }); }
    if (p === "/auth/out") return send(res, 200, { ok: true }, { "set-cookie": "pv=; Path=/; Max-Age=0" });
    const v = p.match(/^\/api\/view\/([A-Za-z0-9_]+)\/([^/]+)$/);
    if (v) { if (!viewNames.has(v[1])) return send(res, 404, { error: "no such view" });
      const state = await rt.runPromise(Effect.gen(function* () { const c: any = yield* AppApi.clientInProcess; return yield* c[v[1]].get(decodeURIComponent(v[2])); }).pipe(Effect.scoped) as any);
      const me = who(req), r = viewFor(viewAccess.get(v[1]), state, me, !!me && me.email === OWNER, heldBy(me?.email));
      return r.status === 200 ? send(res, 200, { ok: true, state: r.state }) : send(res, r.status, { ok: false, error: r.status === 401 ? "sign_in" : viewAccess.get(v[1])?.who === "role" ? "role_only" : "owner_only" }); }
    if (p.startsWith("/api/owner/")) { const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" }); if (me.email !== OWNER) return send(res, 403, { ok: false, error: "owner_only" });
      // Test mode: every test charge is an order of one item.
      if (p === "/api/owner/orders") return send(res, 200, { ok: true, live: false, test: true, orders: [...charges].reverse().map((c) => ({ id: c.id ?? c.at, at: Date.parse(c.at), email: c.who, currency: c.currency, amount: c.amount, refunded: c.refunded ? c.amount : 0, items: [{ label: c.label, amount: c.amount }], status: c.refunded ? "refunded" : "paid" })) });
      if (p === "/api/owner/codes") { kv.codes = kv.codes ?? [];
        if (req.method === "POST") { const b: any = await bodyOf(req);
          if (b.action === "off" || b.action === "on") { const c = kv.codes.find((x: any) => x.code === More.cleanCode(b.code)); if (!c) return send(res, 404, { ok: false, error: "code_unknown" }); c.off = b.action === "off"; }
          else { const c = More.newCode(b); if (typeof c === "string") return send(res, 400, { ok: false, error: c }); if (kv.codes.some((x: any) => x.code === c.code)) return send(res, 409, { ok: false, error: "code_taken" }); kv.codes.push(c); }
          kvSave(); }
        return send(res, 200, { ok: true, codes: kv.codes }); }
      if (p === "/api/owner/invites") { kv.invited = kv.invited ?? [];
        if (req.method === "POST") { const b: any = await bodyOf(req); const emails = String(b.email ?? "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
          if (!emails.length || emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) return send(res, 400, { ok: false, error: "bad_email" });
          if (b.remove === true) kv.invited = kv.invited.filter((x: string) => !emails.includes(x));
          else { const added = emails.filter((e) => !kv.invited.includes(e)); kv.invited.push(...added); if (b.tell !== false) for (const e of added) mailOut({ to: e, line: `You're invited to ${brandName}` }); }
          kvSave(); }
        return send(res, 200, { ok: true, invite: INVITE, invited: kv.invited }); }
      if (p === "/api/owner/message" && req.method === "POST" && TICKETS) { const b: any = await bodyOf(req);
        const subject = String(b.subject ?? "").trim().slice(0, 120), text = String(b.body ?? "").trim().slice(0, 2000);
        if (!subject || !text) return send(res, 400, { ok: false, error: "subject_and_message" });
        const rows = await readList(TICKETS.view, TICKETS.list), events = TICKETS.event ? await readList(TICKETS.event.view, TICKETS.event.list) : [];
        const picked = rows.filter((r: any) => { const v = More.ticketView(TICKETS, r, events); return b.event === "all" || `${v.title}|${v.at ?? ""}` === String(b.event ?? ""); });
        let sent = 0, refunded = 0; const seen = new Set<string>();
        for (const r of picked) { const to = kv[`who:${String(r[TICKETS.who])}`]; if (to?.e && !seen.has(to.e)) { seen.add(to.e); mailOut({ to: to.e, line: subject, fields: { body: text } }); sent++; }
          if (b.refund === true) for (const [c, x] of cancels) if (x.refund) { const k = `paid:${await More.matchKey(x.of, cancelKeys.get(c) ?? [], r)}`, ref = kv[k]; if (ref) { const ch = charges.find((y) => y.id === ref.pay); if (ch && !ch.refunded) { ch.refunded = true; refunded++; } delete kv[k]; } } }
        saveCharges(); kvSave(); return send(res, 200, { ok: true, sent, refunded, failed: 0, bookings: picked.length }); }
      if (p === "/api/owner/settings") { kv.settings = kv.settings ?? {}; if (req.method === "POST") { const b: any = await bodyOf(req); if (typeof b.twoStepStaff === "boolean") kv.settings.twoStepStaff = b.twoStepStaff; if (b.gift && typeof b.gift === "object") kv.settings.gift = { on: b.gift.on === true, amounts: More.giftAmounts(b.gift.amounts) }; kvSave(); }
        return send(res, 200, { ok: true, settings: kv.settings }); }
      // Preview only: move the clock forward, run the quarter-hour timer now, end or renew a test membership, read the outbox.
      if (p === "/api/owner/clock" && req.method === "POST") { const b: any = await bodyOf(req); clockOffset += Math.max(0, Number(b.add ?? 0)); return send(res, 200, { ok: true, now: clock(), ran: await tick(clock()) }); }
      if (p === "/api/owner/tick" && req.method === "POST") return send(res, 200, { ok: true, now: clock(), ran: await tick(clock()) });
      if (p === "/api/owner/outbox") return send(res, 200, { ok: true, mail: outbox });
      if (p === "/api/owner/membership" && req.method === "POST") { const b: any = await bodyOf(req); const c: any = charges.find((x: any) => x.id === b.id && x.every); if (!c) return send(res, 404, { ok: false, error: "no_membership" });
        const pr = prices.get(c.command), next = b.phase === "renew" ? pr?.renews : pr?.ends; if (!next) return send(res, 200, { ok: true, ran: null });
        const r = await runSystem(next, c.input ?? {}); if (b.phase === "end" && r.ok) { c.ended = true; saveCharges(); if (c.email) mailOut({ to: c.email, line: "Your membership has ended" }); }
        return send(res, 200, { ok: r.ok, ran: next, ...(r.ok ? {} : { refused: r.refused }) }); }
      if (p === "/api/owner/refund" && req.method === "POST") { const b: any = await bodyOf(req); const c = charges.find((x) => (x.id ?? x.at) === b.id); if (!c) return send(res, 404, { ok: false, error: "no such payment" }); if (c.refunded) return send(res, 400, { ok: false, error: "already refunded" }); c.refunded = true; saveCharges(); return send(res, 200, { ok: true, refunded: c.amount, test: true }); }
      return send(res, 404, { ok: false, error: "not found" }); }
    if (p === "/api/charges") { const me = who(req); if (!me) return send(res, 401, { ok: false, error: "sign_in" }); if (me.email !== OWNER) return send(res, 403, { ok: false, error: "owner_only" });
      return send(res, 200, { ok: true, test: true, total: charges.reduce((n, c) => n + c.amount, 0), charges }); }
    // A native app's in-app purchase, simulated: no App Store here, so it is a test charge like /api/pay's.
    const iq = p.match(/^\/api\/iap\/([A-Za-z0-9_]+)$/);
    if (iq && req.method === "POST") { if (!iap.has(iq[1]!)) return send(res, 404, { ok: false, error: "this action is not sold in the app" });
      const { jws: _j, ...fields } = (await bodyOf(req)) as any; const out = await runOne(iq[1]!, true, who(req), fields); return send(res, out.code, out.body); }
    const m = p.match(/^\/api\/(cmd|pay)\/([A-Za-z0-9_]+)$/);
    // PREVIEW_CHECKOUT_URL: a paid action answers with a checkout address, as the live server's
    // Stripe Checkout does, so the native app's browser path can be tested (no charge is made).
    if (m && m[1] === "pay" && req.method === "POST" && process.env.PREVIEW_CHECKOUT_URL) { await bodyOf(req); if (manifest.signIn && !who(req)) return send(res, 401, { ok: false, error: "sign_in" }); return send(res, 200, { ok: true, url: process.env.PREVIEW_CHECKOUT_URL }); }
    if (m && req.method === "POST") { const out = await runOne(m[2]!, m[1] === "pay", who(req), await bodyOf(req)); return send(res, out.code, out.body); }
    if (p === "/api/checkout" && req.method === "POST") {
      // A basket, in test mode: every line runs in order through the same checks as a single payment;
      // a refused line is charged nothing (as it would be refunded on its own when paying for real).
      const person = who(req), body: any = await bodyOf(req), lines: any[] = Array.isArray(body?.lines) ? body.lines : [];
      if (manifest.signIn && !person) return send(res, 401, { ok: false, error: "sign_in" });
      if (!lines.length || lines.length > 20 || lines.some((l) => !prices.get(String(l?.command))?.cart)) return send(res, 400, { ok: false, error: "please check this" });
      const results: any[] = [];
      for (const l of lines) { const r = await runOne(String(l.command), true, person, { ...(l.body ?? {}), lang: body.lang }); results.push({ command: l.command, ok: !!r.body.ok, refused: r.body.refused, error: r.body.error, paid: r.body.paid }); }
      const amount = results.reduce((n, r) => n + (r.paid?.amount ?? 0), 0);
      return send(res, 200, { ok: results.some((r) => r.ok), lines: results, paid: { amount, currency: prices.get(String(lines[0].command))?.currency ?? "usd", test: true } }); }
    if (p.startsWith("/api")) return send(res, 404, { error: "no such route" });
    send(res, 404, "Not found");
  } catch (e: any) { console.error(e); send(res, 500, { ok: false, error: "failed" }); }
});
function saveLater() { setTimeout(saveCharges, 0); }
// Replays the journal in order before serving. An action the current version refuses (its rules or
// its fields changed) is skipped and counted; everything else comes back as it was.
async function replay() {
  if (!JOURNAL || !fs.existsSync(JOURNAL)) return { ok: 0, skipped: 0 };
  let ok = 0, skipped = 0; const reasons: Record<string, number> = {};
  for (const line of fs.readFileSync(JOURNAL, "utf8").split("\n")) {
    if (!line.trim()) continue; let j: any; try { j = JSON.parse(line); } catch { continue; }
    const cmd = byTag.get(j.tag); if (!cmd) { skipped++; reasons[`${j.tag}: gone`] = (reasons[`${j.tag}: gone`] ?? 0) + 1; continue; }
    const r: any = await rt.runPromise(Effect.gen(function* () { const input: any = yield* Schema.decodeUnknownEffect(cmd)({ ...j.fields, _tag: j.tag }); const c: any = yield* AppApi.clientInProcess; const { _tag, ...f } = input; yield* c[j.tag](f); return "ok"; })
      .pipe(Effect.scoped, Effect.catch((e: any) => Effect.succeed(String(e?._tag ?? "invalid")))) as any);
    if (r === "ok") ok++; else { skipped++; reasons[`${j.tag}: ${r}`] = (reasons[`${j.tag}: ${r}`] ?? 0) + 1; }
  }
  const out = { ok, skipped, reasons, at: new Date().toISOString() };
  if (DATA) try { fs.writeFileSync(DATA + "/replay.json", JSON.stringify(out)); } catch {}
  return out;
}
replay().then((r) => { console.log("replayed", JSON.stringify(r)); server.listen(PORT, "0.0.0.0", () => console.log(`preview on :${PORT}`)); });
