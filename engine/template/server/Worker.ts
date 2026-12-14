// Fixed by Proofbox. Hosts the model on Durable Objects and serves the live app:
// GET / (the screen), GET /manifest.json (commands, refusals, rules), POST /api/cmd/<Command>.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare";
import * as Effect from "effect/Effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { App } from "../src/App.model.ts";
import { AppApi } from "./Api.ts";
import { page, rules, fonts } from "./assets.ts";
import { shapeOf } from "./shape.ts";
import { sendSignInLink, sendSignInCode, sendNotice, stripe, stripeEventFrom, useCloudflareMail, type Secrets } from "./own.ts";
import { verifyAppleTransaction } from "./apple.ts";
import * as More from "./more.ts";
import { qrPng, qrSvg } from "./qr.ts";
import { iapOf, bundleIdsOf, makeAuth, normFieldsOf, normalized, meFieldsOf, mailOf, sendMail, pricesOf, unitsOf, sign, same, ownerCmdsOf, viewAccessOf, viewFor, rolesOf, roleCmdsOf, myRoleFieldsOf, roleGate, sessionCookies } from "./auth.ts";

const AppLive = App.layer(Layer.empty).pipe(Layer.provide(DomainCloudflare.layerDurableObjects()));

const commands: ReadonlyArray<any> = (App as any).commands ?? [];
const shape = shapeOf(App);
// Brand images arrive as data URIs in rules.assets and are served as the app's own files.
const assetFiles = new Map<string, { type: string; bytes: Uint8Array }>();
for (const [name, uri] of Object.entries<string>((rules as any).assets ?? {})) {
  const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(uri ?? "");
  if (m && /^[a-z]+$/.test(name)) assetFiles.set(name, { type: m[1], bytes: Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) });
}
const viewNames = new Set(shape.views.map((v: any) => v.name));
// Own keys (a self-hosted deploy): the app sends its own emails (Resend), takes its own payments
// (Stripe) and keeps its own uploads (R2). Secrets come from the Worker's env at request time; a
// local run (alchemy dev) may carry test values in rules.localSecrets, which a deploy never has.
const OWN = (rules as any).auth?.mode === "own";
let envRef: Record<string, unknown> = {};
const sec: Secrets = (n) => String(envRef[n] ?? (rules as any).localSecrets?.[n] ?? "");
let origin = "";
const appTitle = String((rules as any).title ?? "App");
const authCfg = OWN && (rules as any).auth ? { project: String((rules as any).auth.project ?? "app"), secret: () => sec("CHOONY_APP_SECRET"),
  sendLink: (o: { email: string; name: string; exp: number; token: string; lang: string }) => sendSignInLink(sec, { to: o.email, title: appTitle, lang: o.lang,
    link: `${origin}/auth/link?e=${encodeURIComponent(o.email)}&n=${encodeURIComponent(o.name)}&x=${o.exp}&t=${o.token}` }),
  sendCode: (o: { email: string; name: string; code: string; lang: string }) => sendSignInCode(sec, { to: o.email, code: o.code, title: appTitle, lang: o.lang }) } : (rules as any).auth;
// Sign-in: on when the screen spec asks for it and the app has a signing secret.
const auth = makeAuth(authCfg);
const signIn = !!auth && (rules as any).ui?.signIn === true;
const meFields = meFieldsOf((rules as any).ui);
const normFields = normFieldsOf((rules as any).ui);
const mail = mailOf((rules as any).ui);
const prices = pricesOf((rules as any).ui);
// In-app purchases (native app only): command -> App Store product id, and the bundle ids allowed to sell them.
const iap = iapOf((rules as any).ui), iapBundles = bundleIdsOf((rules as any).ui);
const viewAccess = viewAccessOf((rules as any).ui);
// The person who built the app runs it: owner-only commands are refused from anyone else.
const ownerCmds = ownerCmdsOf((rules as any).ui);
// What the app does by itself (more.ts): the clock, scheduled actions, reminders, cancelling with a
// refund, follow-ups, repeats. Commands the server runs by itself are the owner's from outside.
const UI = (rules as any).ui;
const seatMaps = More.seatMapsOf(UI), nowFields = More.nowFieldsOf(UI), schedules = More.schedulesOf(UI), reminds = More.remindsOf(UI), cancels = More.cancelsOf(UI);
const thens = More.thensOf(UI), repeats = More.repeatsOf(UI), INVITE = More.inviteOnly(UI);
for (const c of More.systemCmdsOf(UI)) ownerCmds.add(c);
const TICKS = schedules.length > 0 || reminds.size > 0;
const TICKETS = More.ticketsOf(UI);
// Roles: the owner assigns people to roles on the Team screen. Who holds which role lives in a
// Cloudflare KV namespace that Alchemy declares and binds with this Worker (a local one under
// alchemy dev). An app without roles declares no namespace.
const ROLES = rolesOf((rules as any).ui), roleCmds = roleCmdsOf((rules as any).ui), myRoles = myRoleFieldsOf((rules as any).ui);
const ownerEmail = String((rules as any).auth?.owner ?? "").trim().toLowerCase();
const isOwner = (p: { email: string } | null) => !!p && !!ownerEmail && p.email.toLowerCase() === ownerEmail;
const files = (rules as any).files as { project: string; key: string; base: string } | null | undefined;
const R2_FILES = OWN && (rules as any).files?.mode === "r2";
const UPLOAD_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };
const shop = ((rules as any).payments ?? {}) as { tax?: boolean; shipping?: string[] };
const manifest = {
  shape,
  ui: (rules as any).ui ?? null,
  assets: Object.fromEntries([...assetFiles].map(([k, f]) => [k, `/assets/${k}?v=${f.bytes.length.toString(36)}${(f.bytes[f.bytes.length >> 1] ?? 0).toString(36)}${(f.bytes[f.bytes.length >> 2] ?? 0).toString(36)}`])),
  title: (rules as any).title ?? "App",
  signIn,
  ownerOnly: [...ownerCmds],
  prices: Object.fromEntries([...prices].map(([k, v]) => [k, { ...(v.from && !v.from.lookup ? { column: v.from.column } : { amount: v.amount }), currency: v.currency, per: v.per, ...(v.every ? { every: v.every } : {}), ...(v.cart && (OWN || !!(rules as any).auth?.secret) ? { cart: true } : {}) }])),
  iap: Object.fromEntries(iap),
  // Sign-in extras the page and the phone app offer: invite-only, two-step, other accounts, discount codes.
  langs: More.appLangs((rules as any).ui),
  invite: More.inviteOnly((rules as any).ui),
  twoStep: !!(rules as any).ui?.signIn,
  signInWith: ((rules as any).auth?.oauth ?? []).filter((x: unknown) => x === "google" || x === "apple"),
  // Where those sign-ins start on the web: Choony's own sign-in service, which ends on this app's /auth/link.
  // Choony's backend answers on choony.app too: the phone apps are allowed to open that address.
  signInPath: (rules as any).auth?.relay && (rules as any).auth?.project ? "/auth/via" : "",
  signInVia: (rules as any).auth?.relay && (rules as any).auth?.project ? `${String((rules as any).auth.relay).replace(/\/app-mail$/, "/oauth/start").replace(/^https:\/\/proofbox\.webface\.cloud\//, "https://choony.app/")}?project=${encodeURIComponent((rules as any).auth.project)}` : "",
  codes: [...pricesOf((rules as any).ui).values()].some((p) => !p.every),
  tickets: More.ticketsOf((rules as any).ui) ? { checkin: More.ticketsOf((rules as any).ui)!.checkin } : null,
  // Apple Wallet passes: signed by Choony's backend, so only for apps that run on Choony's cloud.
  // Notifications in the iPhone and Mac app (the owner's switch; Choony's backend sends them).
  nativePush: !OWN && (rules as any).auth?.push === true,
  // Text reminders: the owner pays for them on Choony; people add their number in their account.
  sms: !OWN && (rules as any).auth?.sms === true && !!(rules as any).ui?.signIn,
  wallet: !!More.ticketsOf((rules as any).ui) && !OWN && !!(rules as any).auth?.relay && (rules as any).auth?.wallet === true,
  brief: (rules as any).brief ?? "",
  rules: (rules as any).rules ?? [],
  proof: (rules as any).proof ?? [],
  commands: commands.map((c: any) => ({
    tag: c.tag ?? c.identifier,
    schema: Schema.toJsonSchemaDocument(c),
    rejects: (c.rejects ?? []).map((r: any) => r.identifier ?? r.name),
    events: (c.events ?? []).map((e: any) => e.identifier ?? e.name),
  })),
};
// Home screen: "Add to Home Screen" (iPhone) and "Install app" (Android) read these. The icon is the
// 512 px PNG made from the logo at ship time; without it, the logo itself.
const brandName = String((rules as any).ui?.brand?.name || manifest.title || "App");
const brandAccent = /^#[0-9a-f]{6}$/i.test((rules as any).ui?.brand?.accent ?? "") ? (rules as any).ui.brand.accent : "#3499cc";
const homeIconUrl: string | null = (manifest.assets as any).icon ?? (manifest.assets as any).logo ?? null;
const htmlEsc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const shortName = brandName.length <= 14 ? brandName : brandName.split(/\s+/).reduce((a, w) => ((a + " " + w).trim().length <= 14 ? (a + " " + w).trim() : a), "") || brandName.slice(0, 14);
const webManifest = JSON.stringify({ name: brandName, short_name: shortName, start_url: "/", scope: "/", display: "standalone", background_color: "#ffffff", theme_color: brandAccent,
  icons: homeIconUrl ? [{ src: homeIconUrl, sizes: (manifest.assets as any).icon ? "512x512" : "any", type: (manifest.assets as any).icon ? "image/png" : assetFiles.get("logo")?.type ?? "image/svg+xml", purpose: "any" }] : [] });
const pageHtml = page.replace("<title>App</title>", `<title>${htmlEsc(brandName)}</title>`).replace("</head>",
  `<meta name="app-lang" content="${More.appLangs((rules as any).ui).join(",")}"><link rel="manifest" href="/app.webmanifest"><meta name="theme-color" content="${brandAccent}"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="${htmlEsc(shortName)}">${homeIconUrl ? `<link rel="apple-touch-icon" href="${homeIconUrl}"><link rel="icon" href="${homeIconUrl}">` : ""}</head>`);
const byTag = new Map(commands.map((c: any) => [c.tag ?? c.identifier, c]));
// The page's service worker: a push wakes it, it asks the app what to show, and a tap opens the app.
const SW_JS = `self.addEventListener("push", (e) => e.waitUntil(fetch("/api/push/inbox", { credentials: "include" }).then((r) => r.json()).catch(() => ({ items: [] })).then((j) => {
  const items = (j && j.items) || [];
  if (!items.length) return self.registration.showNotification(${JSON.stringify(String((rules as any).ui?.brand?.name || (rules as any).title || "App"))}, { body: "", tag: "app" });
  return Promise.all(items.map((x) => self.registration.showNotification(x.title, { body: x.body, tag: x.id, data: { url: "/" } })));
})));
self.addEventListener("notificationclick", (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: "window" }).then((ws) => ws.length ? ws[0].focus() : self.clients.openWindow("/"))); });`;
const fieldNames = new Map(manifest.commands.map((c) => [c.tag, More.fieldNamesOf(c.schema)]));
// A cancel and the paid action it undoes are tied by the fields they share (the class and the person).
const cancelKeys = new Map([...cancels].map(([c, x]) => [c, More.sharedFields(fieldNames.get(c) ?? [], fieldNames.get(x.of) ?? [], [...(nowFields.get(c) ?? []), ...(nowFields.get(x.of) ?? [])])]));
const refundsFor = new Map<string, { cancel: string; fields: string[] }[]>();
for (const [c, x] of cancels) if (x.refund) refundsFor.set(x.of, [...(refundsFor.get(x.of) ?? []), { cancel: c, fields: cancelKeys.get(c) ?? [] }]);
const json = (body: unknown, status = 200) => HttpServerResponse.jsonUnsafe(body, { status });

export default class AppWorker extends Cloudflare.Worker<AppWorker>()(
  "AppWorker",
  // Pinned before 2026-11-17: from that date workerd makes new_module_registry the default and
  // refuses it as an explicit flag, which this Alchemy beta still adds. Deploy and dev both broke.
  { main: import.meta.url, compatibility: { date: "2026-11-16" } },
  Effect.gen(function* () {
    const api = yield* AppApi;
    const teamKv = ROLES.length ? yield* Cloudflare.KV.ReadWriteNamespace(Cloudflare.KV.Namespace("Team")) : null;
    // Own keys: one namespace for rate limits and payments in progress, one bucket for uploads.
    // An app that sells in-app purchases needs the store too: it remembers which App Store transactions it has delivered.
    // So does any app with sign-in or prices: two-step settings, invites, discount codes, reminders,
    // and which payment a cancel refunds all live there.
    const store = OWN || iap.size || signIn || prices.size || TICKS || TICKETS ? yield* Cloudflare.KV.ReadWriteNamespace(Cloudflare.KV.Namespace("Store")) : null;
    const bucket = R2_FILES ? yield* Cloudflare.R2.ReadWriteBucket(Cloudflare.R2.Bucket("Files")) : null;
    // Own keys with Cloudflare email: mail goes out through this Worker's send_email binding (no key).
    const cfMail = OWN && (rules as any).mail?.provider === "cloudflare" ? yield* Cloudflare.Email.Send(Cloudflare.Email.SendEmail("Mail")) : null;
    if (cfMail) useCloudflareMail((m) => Effect.runPromise(cfMail.send(m as any).pipe(Effect.as(true), Effect.orElseSucceed(() => false)) as any));
    const env = yield* Cloudflare.WorkerEnvironment;
    envRef = env as any;
    // At most `max` in `ttl` seconds for one key. Approximate (KV is eventually consistent), which
    // is enough to stop someone using the app to send a flood of emails or checkouts.
    const within = (k: string, max: number, ttl: number): Effect.Effect<boolean> => store ? Effect.gen(function* () {
      const n = Number((yield* Effect.orElseSucceed(store.get(k, "text") as any, () => null)) ?? 0);
      if (n >= max) return false;
      yield* Effect.orElseSucceed(store.put(k, String(n + 1), { expirationTtl: Math.max(60, ttl) }) as any, () => undefined);
      return true;
    }) as any : Effect.succeed(true);
    const kvGet = (k: string): Effect.Effect<any> => store ? Effect.map(Effect.orElseSucceed(store.get(k, "text") as any, () => null), (t: any) => { try { return t ? JSON.parse(t) : null; } catch { return null; } }) as any : Effect.succeed(null);
    // off: what the code took off; a gift card's balance goes down by it.
    const useCode = (code: string, off = 0): Effect.Effect<void> => Effect.gen(function* () {
      const codes: any[] = (yield* kvGet("codes")) ?? [], c = codes.find((x) => x.code === code);
      if (c) { c.used = Number(c.used ?? 0) + 1; if (c.balance != null) c.balance = Math.max(0, Number(c.balance) - Math.max(0, Number(off) || 0)); yield* kvPut("codes", codes, 3650 * 86400); }
    }) as any;
    const PRICE_CUR = String([...prices.values()][0]?.currency ?? "cad").toLowerCase();
    // A gift card was paid for: its code is made, the person it is for gets it by email, and the buyer a copy.
    const issueGift = (job: any): Effect.Effect<{ ok: boolean; refused?: string; error?: string }> => Effect.gen(function* () {
      const g = job.input ?? {}, cents = Math.round(Number(g.amount)), to = String(g.to ?? "").trim().toLowerCase();
      if (!(cents >= 500) || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return { ok: false, refused: "NotAGiftCard" };
      const codes: any[] = (yield* kvGet("codes")) ?? [], code = More.giftCode();
      codes.push({ code, cents, balance: cents, gift: true, used: 0, from: String(g.from ?? "").slice(0, 60), at: Date.now() });
      yield* kvPut("codes", codes.slice(-2000), 3650 * 86400);
      const amount = `${(cents / 100).toFixed(2)} ${PRICE_CUR.toUpperCase()}`, lang = ["en", "fr", "es"].includes(String(job.lang)) ? String(job.lang) : "en";
      const line = ({ en: `A gift card for ${brandName}`, fr: `Une carte-cadeau pour ${brandName}`, es: `Una tarjeta regalo para ${brandName}` } as Record<string, string>)[lang]!;
      const fields = { code, amount, ...(g.from ? { from: String(g.from).slice(0, 60) } : {}) };
      yield* Effect.promise(() => notifyMail({ to: "me", email: to, line, fields, lang, ...(g.message ? { body: String(g.message).slice(0, 500) } : {}) }));
      if (job.email && String(job.email).toLowerCase() !== to) yield* Effect.promise(() => notifyMail({ to: "me", email: String(job.email), line: ({ en: "Your gift card was sent", fr: "Votre carte-cadeau a été envoyée", es: "Tu tarjeta regalo fue enviada" } as Record<string, string>)[lang]!, fields: { to, amount }, lang }));
      return { ok: true };
    }) as any;
    const kvPut = (k: string, v: unknown, ttl = 90 * 86400): Effect.Effect<void> => store ? Effect.asVoid(Effect.orElseSucceed(store.put(k, JSON.stringify(v), { expirationTtl: ttl }) as any, () => undefined)) as any : Effect.void;
    // The app's emails: through the hosted relay, or (own keys) straight from Resend.
    const mailOnly = (m: { to: "me" | "owner"; email?: string; line: string; fields: Record<string, unknown>; lang: string; body?: string }) => {
      if (!OWN) return sendMail((rules as any).auth, m);
      const to = m.to === "owner" ? ownerEmail : String(m.email ?? "");
      return to ? sendNotice(sec, { to, line: m.line, fields: m.fields, base: origin, title: appTitle, lang: m.lang, ...(m.body ? { body: m.body } : {}) }).then(() => undefined) : Promise.resolve();
    };
    // ---------- Notifications on phones (Web Push from the app's own key, and Expo for the native apps) ----------
    const vapidKey = (): Effect.Effect<JsonWebKey | null> => Effect.gen(function* () {
      if (!store) return null;
      const k: any = yield* kvGet("vapid");
      if (k?.d) return k;
      const fresh = yield* Effect.promise(() => More.newVapid());
      yield* kvPut("vapid", fresh, 3650 * 86400);
      return fresh;
    }) as any;
    // A notification for one person: kept in their inbox (what their phone shows), then each of their devices is woken.
    const pushTo = (email: string, title: string, body: string): Effect.Effect<void> => Effect.gen(function* () {
      if (!store || !email) return;
      const e = email.toLowerCase(), subs: any = yield* kvGet(`push:${e}`);
      if (!subs || (!subs.web?.length && !subs.expo?.length && !subs.apns?.length && !subs.fcm?.length)) return;
      const inbox: any[] = (yield* kvGet(`inbox:${e}`)) ?? [];
      yield* kvPut(`inbox:${e}`, [...inbox, { id: crypto.randomUUID().slice(0, 8), title: title.slice(0, 120), body: body.slice(0, 240), at: Date.now() }].slice(-20), 14 * 86400);
      const jwk = yield* vapidKey(), gone: string[] = [];
      for (const s of subs.web ?? []) {
        const r = yield* Effect.promise(() => More.vapidHeader(jwk!, s.endpoint).then((auth) => fetch(s.endpoint, { method: "POST", headers: { authorization: auth, ttl: "86400", "content-length": "0", urgency: "normal" } })).then((x) => x.status, () => 0));
        if (r === 404 || r === 410) gone.push(s.endpoint);
      }
      if (subs.expo?.length) yield* Effect.promise(() => fetch("https://exp.host/--/api/v2/push/send", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(subs.expo.map((to: string) => ({ to, title: title.slice(0, 120), body: body.slice(0, 240), sound: "default" }))) }).then(() => undefined, () => undefined));
      // iPhone and Mac apps: Choony's backend sends through Apple's push service with Choony's team key.
      const ha = (rules as any).auth;
      if ((subs.apns?.length || subs.fcm?.length) && !OWN && ha?.secret && ha?.relay) {
        const raw = JSON.stringify({ project: ha.project, at: Math.floor(Date.now() / 1000), to: subs.apns ?? [], android: subs.fcm ?? [], title: title.slice(0, 120), body: body.slice(0, 240) });
        const sig = yield* Effect.promise(() => sign(ha.secret, raw));
        const r: any = yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-push"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then((x) => x.json(), () => ({})));
        if (Array.isArray(r?.gone)) gone.push(...r.gone.map(String));
      }
      if (gone.length) yield* kvPut(`push:${e}`, { ...subs, web: (subs.web ?? []).filter((s: any) => !gone.includes(s.endpoint)), apns: (subs.apns ?? []).filter((a: any) => !gone.includes(a.t)), fcm: (subs.fcm ?? []).filter((a: any) => !gone.includes(a.t)) }, 400 * 86400);
    }).pipe(Effect.catch(() => Effect.void)) as any;
    // Every email to a person also reaches their phone, when they turned notifications on.
    // Text reminders (a paid add-on on Choony): the person's number, when they gave one, gets the same line by text.
    const smsTo = (email: string, text: string, kind: "reminder" | "message"): Effect.Effect<void> => Effect.gen(function* () {
      const ha = (rules as any).auth;
      if (OWN || ha?.sms !== true || !ha?.secret || !ha?.relay || !store || !email) return;
      const n: any = yield* kvGet(`sms:${email.toLowerCase()}`);
      if (!n?.phone) return;
      const raw = JSON.stringify({ project: ha.project, at: Math.floor(Date.now() / 1000), to: n.phone, text: `${brandName}: ${text}`.slice(0, 280), kind });
      const sig = yield* Effect.promise(() => sign(ha.secret, raw));
      yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-sms"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(() => undefined, () => undefined));
    }).pipe(Effect.catch(() => Effect.void)) as any;
    const notifyMail = (m: { to: "me" | "owner"; email?: string; line: string; fields: Record<string, unknown>; lang: string; body?: string; text?: "reminder" | "message" }) =>
      (m.text && m.to === "me" && m.email ? Effect.runPromise(smsTo(m.email, m.body ? `${m.line}. ${m.body}` : m.line, m.text)) : Promise.resolve()).then(() => mailOnly(m)).then(() => (m.to === "me" && m.email ? Effect.runPromise(pushTo(m.email, m.line, m.body ?? Object.entries(m.fields ?? {}).filter(([, v]) => typeof v === "string" || typeof v === "number").slice(0, 3).map(([k, v]) => `${k}: ${v}`).join(" · ")) as any) : undefined), () => undefined);
    const teamOf = (): Effect.Effect<Record<string, string[]>> =>
      teamKv ? teamKv.get("team", "text").pipe(Effect.map((t) => { try { return t ? JSON.parse(t) : {}; } catch { return {}; } }), Effect.orElseSucceed(() => ({}))) as any : Effect.succeed({});
    const heldBy = (email?: string) => Effect.map(teamOf(), (t) => (email ? (t[email.toLowerCase()] ?? []).filter((r) => ROLES.includes(r)) : []));
    // The model's services exist here at init; request handlers are given them.
    const services = yield* Effect.context<never>();
    // Runs a paid action after the payment went through (hosted relay or Stripe webhook).
    // pay/amount: which payment this was (a cancel may refund it later); code: the discount code it used.
    const runPaid = (job: { command: string; input: any; email?: string; lang?: string; extra?: Record<string, string>; quiet?: boolean; pay?: string; line?: number; amount?: number; code?: string; off?: number }): Effect.Effect<{ ok: boolean; refused?: string; error?: string }> => {
      if (job.command === "__gift") return issueGift(job);
      const cmd = byTag.get(job.command);
      if (!cmd || !prices.has(job.command)) return Effect.succeed({ ok: false, refused: "NoSuchCommand" });
      return Effect.gen(function* () {
        const input = yield* Schema.decodeUnknownEffect(cmd)({ ...job.input, _tag: job.command });
        const client: any = yield* AppApi.clientInProcess;
        const { _tag, ...fields } = input as any;
        // The seat may have gone while this person was paying: then nothing is booked and the payment is refunded.
        if (yield* seatCheck(job.command, fields)) return { ok: false, refused: "SeatTaken" };
        const receipt: any = yield* client[job.command](fields);
        // A paid action that recorded nothing did nothing for the money (for example a second
        // booking by someone already booked, which the model quietly accepts): say so, and the
        // payment is refunded.
        if (Array.isArray(receipt?.events) && receipt.events.length === 0) return { ok: false, refused: "NothingChanged" };
        // The same emails a free action sends: a confirmation to the person who paid, a note to the owner.
        const how = job.quiet ? undefined : mail.get(job.command);
        const lang = ["en", "fr", "es"].includes(String(job.lang)) ? String(job.lang) : "en";
        if (how?.me && typeof job.email === "string" && job.email) yield* Effect.promise(() => notifyMail({ to: "me", email: String(job.email), line: how.line, fields, lang }));
        if (!job.quiet && (how?.owner || (OWN && job.extra && Object.keys(job.extra).length))) yield* Effect.promise(() => notifyMail({ to: "owner", line: how?.line ?? `New order: ${job.command}`, fields: { ...fields, ...(job.extra ?? {}) }, lang }));
        if (job.code) yield* useCode(job.code, job.off);
        yield* after(job.command, fields, String(job.email ?? ""), lang, job.pay ? { pay: String(job.pay), amount: Number(job.amount ?? 0), ...(job.line != null ? { line: job.line } : {}) } : undefined);
        return { ok: true };
      }).pipe(
        Effect.provide(services),
        Effect.catch((e: any) => Effect.succeed(e && typeof e._tag === "string" && manifest.commands.some((c) => c.rejects.includes(e._tag)) ? { ok: false, refused: e._tag as string } : { ok: false, error: String(e?.message ?? e) })),
        Effect.scoped,
      ) as any;
    };
    // The owner's list of orders (newest first, last 500), kept beside the payments themselves.
    const indexOrder = (o: Record<string, unknown>) => Effect.gen(function* () {
      const list: any[] = (yield* kvGet("orders")) ?? [];
      yield* kvPut("orders", [o, ...list.filter((x) => x.id !== o.id)].slice(0, 500), 400 * 86400);
    });
    // Checks one priced request exactly as the free command would be checked (owner, role, the
    // person's own fields, the command's schema) and works out what it costs. A per-item price is
    // read from the row the request points at, never from the page. Used by a single payment and
    // by each line of a basket.
    const quote = (tag: string, body0: any, person: any): Effect.Effect<{ ok: true; input: any; amount: number; label: string; price: any } | { ok: false; status: number; error: string }> => Effect.gen(function* () {
      const body = normalized(body0, normFields.get(tag));
      const price: any = prices.get(tag), cmd = byTag.get(tag);
      if (!price || !cmd) return { ok: false as const, status: 404, error: "this action has no price" };
      if (ownerCmds.has(tag) && !isOwner(person)) return { ok: false as const, status: 403, error: "owner_only" };
      const rg = roleGate(tag, body ?? {}, roleCmds, myRoles, yield* heldBy(person?.email), isOwner(person), ROLES);
      if (!rg.ok) return { ok: false as const, status: 403, error: rg.error as string };
      if (yield* staffNeedsTwoStep(tag, person)) return { ok: false as const, status: 403, error: "two_step_required" };
      const mine = { ...(person ? Object.fromEntries((meFields.get(tag) ?? []).map((f) => [f, person.handle])) : {}), ...rg.fill, ...More.nowFill(nowFields.get(tag)) };
      const ok = yield* Schema.decodeUnknownEffect(cmd)({ ...body, ...mine, _tag: tag }).pipe(Effect.map(() => true), Effect.orElseSucceed(() => false));
      if (!ok) return { ok: false as const, status: 400, error: "please check this" };
      const seatErr = yield* seatCheck(tag, { ...body, ...mine });
      if (seatErr) return { ok: false as const, status: 409, error: seatErr };
      const { _tag, lang: _l, ...input } = { ...body, ...mine } as any;
      let amount = price.amount, label = price.label;
      if (price.from) {
        const from = price.from;
        const read = Effect.gen(function* () { const client: any = yield* AppApi.clientInProcess; return yield* client[from.view].get(shape.views.find((v: any) => v.name === from.view)?.constKey ?? "all"); }).pipe(Effect.provide(services), Effect.catch(() => Effect.succeed(null)), Effect.scoped) as Effect.Effect<any>;
        const find = (state: any) => (state?.[from.list] ?? []).find((r: any) => Object.entries(from.fill as Record<string, string>).every(([field, col]) => String(r?.[col]) === String(input[field])));
        // The list is brought up to date a moment after each change: give a just-added item a few tries.
        let row: any = find(yield* read);
        // (A price lookup waits the same way: a sibling registered a second ago must already count.)
        for (let i = 0; i < 4 && !row; i++) { yield* Effect.sleep("450 millis"); row = find(yield* read); }
        if (from.lookup && !row) amount = price.amount; // no matching row: the ordinary price
        else {
          amount = Math.round(Number(row?.[from.column] ?? 0));
          if (!row || !(amount >= 100 && amount <= 500000)) return { ok: false as const, status: 400, error: "this has no price" };
        }
        // The item's own name from its record (for the receipt, the order email and Stripe's page), never the page's word for it.
        const nm = from.lookup ? null : ["title", "name", "item", "product"].map((k) => row?.[k]).find((v) => typeof v === "string" && v.trim());
        if (nm) label = String(nm).trim().slice(0, 80);
      }
      // Per day or per item: multiply by units read from the request's own fields (the same ones the command records).
      if (price.per) {
        const n = unitsOf(price.per, input);
        if (!n) return { ok: false as const, status: 400, error: "please check this" };
        amount = amount * n; label = `${label} × ${n}${price.per.days ? (n === 1 ? " day" : " days") : ""}`;
        if (amount > 2_000_000) return { ok: false as const, status: 400, error: "please check this" };
      }
      return { ok: true as const, input, amount, label, price };
    }) as any;
    // ---------- Who is asking ----------
    // The signed-in person, as the session says, before any check of this app's own (two-step, invites).
    const rawPerson = (request: any): Effect.Effect<any> => (signIn && auth ? Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : Effect.succeed(null)) as any;
    const twoStepOf = (email: string): Effect.Effect<any> => Effect.map(kvGet(`2fa:${email.toLowerCase()}`), (x: any) => (x?.on ? x : null)) as any;
    const settingsOf = (): Effect.Effect<any> => Effect.map(kvGet("settings"), (x: any) => x ?? {}) as any;
    const invitedOf = (): Effect.Effect<string[]> => Effect.map(kvGet("invited"), (x: any) => (Array.isArray(x) ? x : [])) as any;
    // Invite-only: the owner, anyone holding a role, and the emails the owner invited.
    const mayEnter = (email: string): Effect.Effect<boolean> => Effect.gen(function* () {
      if (!INVITE) return true;
      const e = email.toLowerCase();
      if (e === ownerEmail) return true;
      if ((yield* heldBy(e)).length) return true;
      return (yield* invitedOf()).includes(e);
    }) as any;
    const known = new Set<string>();
    // The person for every route that acts or reads: invite-only and two-step are applied here, and
    // the app learns which email a public handle belongs to (for reminders and "tell").
    const who = (request: any): Effect.Effect<any> => Effect.gen(function* () {
      const p: any = yield* rawPerson(request);
      if (!p) return null;
      if (!(yield* mayEnter(p.email))) return null;
      if (!p.twoStep && (yield* twoStepOf(p.email))) return null;
      if (!known.has(p.handle)) { known.add(p.handle); if (!(yield* kvGet(`who:${p.handle}`))) yield* kvPut(`who:${p.handle}`, { e: p.email }, 400 * 86400); }
      return p;
    }) as any;
    // Owner and staff may be made to use two-step sign-in (the owner's setting).
    const staffNeedsTwoStep = (tag: string, person: any): Effect.Effect<boolean> => Effect.gen(function* () {
      if (!person || person.twoStep) return false;
      if (!ownerCmds.has(tag) && !roleCmds.has(tag)) return false;
      return (yield* settingsOf()).twoStepStaff === true;
    }) as any;

    // ---------- Commands the server runs by itself ----------
    const runSystem = (tag: string, fields: Record<string, unknown>): Effect.Effect<{ ok: boolean; refused?: string; error?: string }> => {
      const cmd = byTag.get(tag);
      if (!cmd) return Effect.succeed({ ok: false, error: "no such command" });
      return Effect.gen(function* () {
        const input = yield* Schema.decodeUnknownEffect(cmd)({ ...fields, ...More.nowFill(nowFields.get(tag)), _tag: tag });
        const client: any = yield* AppApi.clientInProcess;
        const { _tag, ...f } = input as any;
        const receipt: any = yield* client[tag](f);
        return Array.isArray(receipt?.events) && receipt.events.length === 0 ? { ok: false, refused: "NothingChanged" } : { ok: true };
      }).pipe(
        Effect.provide(services),
        Effect.catch((e: any) => Effect.succeed(e && typeof e._tag === "string" && manifest.commands.some((c) => c.rejects.includes(e._tag)) ? { ok: false, refused: e._tag as string } : { ok: false, error: String(e?.message ?? e) })),
        Effect.scoped,
      ) as any;
    };
    const readList = (view: string, list: string): Effect.Effect<any[]> => Effect.gen(function* () {
      const client: any = yield* AppApi.clientInProcess;
      const state: any = yield* client[view].get(shape.views.find((v: any) => v.name === view)?.constKey ?? "all");
      return Array.isArray(state?.[list]) ? state[list] : [];
    }).pipe(Effect.provide(services), Effect.catch(() => Effect.succeed([])), Effect.scoped) as any;
    // Reserved seats: a seat must be on the map and free for this show, whatever the app's own rules say.
    const seatCheck = (tag: string, input: any): Effect.Effect<string | null> => Effect.gen(function* () {
      for (const sm of seatMaps.get(tag) ?? []) {
        const v = input?.[sm.field];
        if (!More.seatValid(sm, v)) return "no_such_seat";
        if (More.seatsTaken(sm, yield* readList(sm.view, sm.list), input).includes(String(v).toUpperCase())) return "seat_taken";
      }
      return null;
    }) as any;
    // ---------- Tickets ----------
    const ticketRows = (): Effect.Effect<{ rows: any[]; events: any[] }> => Effect.gen(function* () {
      if (!TICKETS) return { rows: [], events: [] };
      const rows = yield* readList(TICKETS.view, TICKETS.list), events = TICKETS.event ? yield* readList(TICKETS.event.view, TICKETS.event.list) : [];
      return { rows, events };
    }) as any;
    const findTicket = (code: string): Effect.Effect<any> => Effect.gen(function* () {
      if (!TICKETS || !auth) return null;
      const { rows, events } = yield* ticketRows();
      for (const r of rows) if ((yield* Effect.promise(() => More.ticketCode(auth.mac, TICKETS, r))) === code) return { row: r, ...More.ticketView(TICKETS, r, events) };
      return null;
    }) as any;
    const mayCheckIn = (person: any): Effect.Effect<boolean> => Effect.gen(function* () {
      if (!person) return false;
      if (isOwner(person)) return true;
      const held = yield* heldBy(person.email);
      return !!TICKETS && TICKETS.checkin.some((r) => held.includes(r));
    }) as any;

    // Refunds one earlier payment (a whole payment, or one line of a basket) for a cancel.
    // amount: less than what was paid when a cancel keeps a fee.
    const refundRef = (ref: any, amount?: number): Effect.Effect<boolean> => Effect.gen(function* () {
      const ha = (rules as any).auth;
      if (!OWN) {
        if (!ha?.secret || !ha?.relay) return false;
        const raw = JSON.stringify({ project: ha.project, at: Math.floor(Date.now() / 1000), pay: String(ref.pay), why: "cancelled", ...(amount != null && amount < Number(ref.amount) ? { amount } : {}) });
        const sig = yield* Effect.promise(() => sign(ha.secret, raw));
        const r = yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-refund"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then((x) => x.json().then((j: any) => !!j?.ok || /already/.test(String(j?.error ?? ""))), () => false));
        return r;
      }
      const row: any = yield* kvGet(`pay:${ref.pay}`);
      if (!row?.intent) return false;
      return yield* Effect.promise(() => stripe(sec, "POST", "/v1/refunds", { payment_intent: row.intent, amount: amount ?? Number(ref.amount), metadata: { choony: "app-pay", pay: ref.pay, reason: "cancelled" } }, `cancel-refund-${ref.pay}-${ref.line ?? 0}`).then(() => true, () => false));
    }) as any;
    // What follows an action that went through: its reminder, the refund a cancel brings, the follow-up.
    const after = (tag: string, fields: Record<string, unknown>, email: string, lang: string, paid?: { pay: string; line?: number; amount: number }): Effect.Effect<void> => Effect.gen(function* () {
      if (!store) return;
      // A paid action remembers its payment under the fields a cancel shares with it.
      if (paid) for (const r of refundsFor.get(tag) ?? []) yield* kvPut(`paid:${yield* Effect.promise(() => More.matchKey(tag, r.fields, fields))}`, { ...paid, email }, 400 * 86400);
      const rm = reminds.get(tag);
      if (rm && email) {
        const list: any[] = (yield* kvGet("reminders")) ?? [];
        const key = yield* Effect.promise(() => More.matchKey(tag, Object.keys(rm.match), fields));
        if (list.length < 5000 && !list.some((x) => x.k === key && x.e === email)) yield* kvPut("reminders", [...list, { k: key, c: tag, e: email, l: lang, f: Object.fromEntries(Object.keys(rm.match).map((m) => [m, fields[m]])) }], 400 * 86400);
      }
      const cx = cancels.get(tag);
      if (cx) {
        const shared = cancelKeys.get(tag) ?? [];
        // The reminder for the booking goes.
        const rmOf = reminds.get(cx.of);
        if (rmOf && email) {
          const list: any[] = (yield* kvGet("reminders")) ?? [];
          const left = list.filter((x) => !(x.c === cx.of && x.e === email && shared.every((f) => !(f in x.f) || String(x.f[f]) === String(fields[f]))));
          if (left.length !== list.length) yield* kvPut("reminders", left, 400 * 86400);
        }
        if (cx.refund) {
          const k = `paid:${yield* Effect.promise(() => More.matchKey(cx.of, shared, fields))}`, ref: any = yield* kvGet(k);
          const back = ref ? More.refundBack(Number(ref.amount), cx) : 0;
          if (ref && back > 0) {
            const ok = yield* refundRef(ref, back);
            yield* kvPut(k, { ...ref, refunded: ok }, ok ? 86400 : 400 * 86400);
            if (ok && store) yield* Effect.asVoid(Effect.orElseSucceed(store.delete(k) as any, () => undefined));
            const c = `${(back / 100).toFixed(2)}`;
            if (ok && (ref.email || email)) yield* Effect.promise(() => notifyMail({ to: "me", email: String(ref.email || email), line: "Your payment was refunded", fields: { ...fields, refunded: c }, lang }));
            if (!ok) yield* Effect.promise(() => notifyMail({ to: "owner", line: `Please refund by hand: "${tag}" went through but the automatic refund failed`, fields: { ...fields, amount: c, payment: String(ref.pay) }, lang }));
          }
        }
      }
      const th = thens.get(tag);
      if (th) {
        const row = More.firstMatch(yield* readList(th.view, th.list), th.match, fields);
        if (row) {
          const f = More.fillFrom(row, th.fill), out = yield* runSystem(th.command, f);
          if (out.ok && th.tell && row[th.tell] != null) {
            const to: any = yield* kvGet(`who:${String(row[th.tell])}`);
            if (to?.e) yield* Effect.promise(() => notifyMail({ to: "me", email: String(to.e), line: th.line || "There is news about your booking", fields: f, lang, text: "reminder" }));
            // Seated from a waitlist after a cancel: they get the booking's reminder too, as if they had booked.
            const rmx = cancels.get(tag) ? reminds.get(cancels.get(tag)!.of) : undefined;
            if (to?.e && rmx) {
              const of = cancels.get(tag)!.of, list: any[] = (yield* kvGet("reminders")) ?? [], key = yield* Effect.promise(() => More.matchKey(of, Object.keys(rmx.match), f));
              if (!list.some((x) => x.k === key && x.e === to.e)) yield* kvPut("reminders", [...list, { k: key, c: of, e: String(to.e), l: lang, f: Object.fromEntries(Object.keys(rmx.match).map((m) => [m, f[m]])) }], 400 * 86400);
            }
          }
        }
      }
    }).pipe(Effect.catch(() => Effect.void)) as any;

    // A membership renewed or ended: runs the price's "renews" or "ends" action with the same fields.
    const memberPhase = (job: { command: string; input: any; email?: string; lang?: string }, phase: "renew" | "end"): Effect.Effect<{ ran?: string; refused?: string }> => Effect.gen(function* () {
      const pr = prices.get(job.command), next = phase === "renew" ? pr?.renews : pr?.ends;
      if (!pr?.every || !next) return {};
      const out = yield* runSystem(next, job.input ?? {});
      if (phase === "end" && job.email) yield* Effect.promise(() => notifyMail({ to: "me", email: String(job.email), line: "Your membership has ended", fields: job.input ?? {}, lang: String(job.lang ?? "en") }));
      return out.ok ? { ran: next } : { refused: out.refused ?? out.error ?? "failed" };
    }) as any;

    // ---------- Every quarter hour: scheduled actions, then reminders ----------
    const tick = (at: number): Effect.Effect<void> => Effect.gen(function* () {
      if (!store) return;
      for (let i = 0; i < schedules.length; i++) {
        const s = schedules[i]!, period = More.periodOf(s, at);
        if ((yield* kvGet(`sched:${i}:${s.command}`)) === period) continue;
        yield* kvPut(`sched:${i}:${s.command}`, period, 400 * 86400);
        if (!s.rows) { yield* runSystem(s.command, {}); continue; }
        const rows = (yield* readList(s.rows.view, s.rows.list)).slice(0, 500);
        for (const row of rows) {
          const f = More.fillFrom(row, s.rows.fill);
          if (s.rows.due) {
            const t = Number(row?.[s.rows.due.column]);
            if (!Number.isFinite(t) || at < t - s.rows.due.before) continue;
            const k = `ran:${yield* Effect.promise(() => More.matchKey(s.command, Object.keys(f), f))}`;
            if (yield* kvGet(k)) continue;
            yield* kvPut(k, 1, 400 * 86400);
          }
          yield* runSystem(s.command, f);
        }
      }
      const list: any[] = (yield* kvGet("reminders")) ?? [];
      if (!list.length) return;
      const lists = new Map<string, any[]>(), keep: any[] = [];
      for (const x of list) {
        const rm = reminds.get(x.c);
        if (!rm) continue;
        const lk = `${rm.view}/${rm.list}`;
        if (!lists.has(lk)) lists.set(lk, yield* readList(rm.view, rm.list));
        const row = More.rowFor(lists.get(lk)!, rm.match, x.f), d = More.reminderDue(row, rm, at);
        if (d === "wait") { keep.push(x); continue; }
        if (d === "send") yield* Effect.promise(() => notifyMail({ to: "me", email: x.e, line: rm.line, text: "reminder", fields: Object.fromEntries(Object.entries(row ?? {}).filter(([k, v]) => !/id$/i.test(k) && (typeof v === "string" || typeof v === "number")).slice(0, 8)), lang: x.l }));
      }
      if (keep.length !== list.length) yield* kvPut("reminders", keep, 400 * 86400);
    }).pipe(Effect.catch(() => Effect.void)) as any;
    if (TICKS) yield* Cloudflare.Workers.cron("*/15 * * * *", (controller: any) => tick(Number(controller.scheduledTime) || Date.now()));

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const url = new URL(request.url, "http://localhost");
        // The app's own address, for links in emails and Stripe's return pages. Pinned by the studio
        // after deploy (APP_BASE); before that, from the Host header (request.url is only a path here).
        if (OWN) { const host = String(request.headers["host"] ?? ""); origin = sec("APP_BASE") || (host ? `${/^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https"}://${host}` : url.origin); }
        if ((url.pathname === "/" || url.pathname === "/rules" || url.pathname === "/embed") && request.method === "GET")
          return HttpServerResponse.text(pageHtml, { headers: { "content-type": "text/html; charset=utf-8" } });
        if (url.pathname === "/app.webmanifest" && request.method === "GET")
          return HttpServerResponse.text(webManifest, { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" } });
        if (url.pathname === "/manifest.json") return json(manifest);
        const fm = url.pathname.match(/^\/fonts\/([a-z0-9-]+\.woff2)$/);
        if (fm && Object.hasOwn(fonts, fm[1]!)) return HttpServerResponse.uint8Array(Uint8Array.from(atob(fonts[fm[1]!]!), (c) => c.charCodeAt(0)), { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" } });
        // Uploads go to Choony's file store under this app's own key; the page then sends the
        // returned address as the field's value.
        if (url.pathname === "/api/upload" && request.method === "POST" && bucket) {
          if (signIn && auth && !(yield* who(request))) return json({ ok: false, error: "sign_in" }, 401);
          const type = String(request.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase(), ext = UPLOAD_TYPES[type];
          if (!ext) return json({ ok: false, error: "photos (jpg, png, webp, gif) or pdf only" }, 415);
          if (!(yield* within(`up:${new Date().toISOString().slice(0, 13)}`, 500, 3600))) return json({ ok: false, error: "too_many" }, 429);
          const body = yield* Effect.orElseSucceed(request.arrayBuffer, () => new ArrayBuffer(0));
          if (!body.byteLength || body.byteLength > 10 * 1024 * 1024) return json({ error: "files up to 10 MB" }, 413);
          const name = `${crypto.randomUUID().replace(/-/g, "")}.${ext}`;
          const ok = yield* Effect.match(bucket.put(name, body, { httpMetadata: { contentType: type } }) as any, { onFailure: () => false, onSuccess: () => true });
          return ok ? json({ ok: true, url: `/files/${name}` }) : json({ ok: false, error: "failed" }, 500);
        }
        const fl = url.pathname.match(/^\/files\/([a-f0-9]{32}\.(jpg|png|webp|gif|pdf))$/);
        if (fl && bucket && request.method === "GET") {
          const obj: any = yield* Effect.orElseSucceed(bucket.get(fl[1]!) as any, () => null);
          if (!obj) return HttpServerResponse.text("Not found", { status: 404 });
          const bytes = yield* Effect.orElseSucceed(obj.bytes() as Effect.Effect<Uint8Array>, () => new Uint8Array());
          const type = Object.entries(UPLOAD_TYPES).find(([, e]) => e === fl[2])?.[0] ?? "application/octet-stream";
          return HttpServerResponse.uint8Array(bytes, { headers: { "content-type": type, "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "public, max-age=86400" } });
        }
        if (url.pathname === "/api/upload" && request.method === "POST") {
          if (!files?.key) return json({ error: "uploads are off" }, 404);
          if (signIn && auth && !(yield* who(request))) return json({ ok: false, error: "sign_in" }, 401);
          const type = String(request.headers["content-type"] ?? "");
          const body = yield* Effect.orElseSucceed(request.arrayBuffer, () => new ArrayBuffer(0));
          if (!body.byteLength || body.byteLength > 10 * 1024 * 1024) return json({ error: "files up to 10 MB" }, 413);
          const r = yield* Effect.promise(() => fetch(`${files.base}/files/upload`, { method: "POST", headers: { "content-type": type, "x-proof-files": `${files.project}.${files.key}` }, body }).then(async (x) => ({ status: x.status, j: await x.json().catch(() => ({})) })));
          return json(r.j, r.status);
        }
        if (url.pathname.startsWith("/auth/")) {
          if (!signIn || !auth) return json({ error: "sign-in is off" }, 404);
          if (url.pathname === "/auth/me") {
            const raw: any = yield* rawPerson(request);
            if (raw && !(yield* mayEnter(raw.email))) return json({ signedIn: false, error: "not_invited" });
            const two: any = raw ? yield* twoStepOf(raw.email) : null;
            if (raw && two && !raw.twoStep) return json({ signedIn: false, twoStep: "needed", name: raw.name });
            const p = yield* who(request);
            return json(p ? { signedIn: true, name: p.name, handle: p.handle, email: p.email, owner: isOwner(p), roles: yield* heldBy(p.email), twoStep: !!two, twoStepStaff: (yield* settingsOf()).twoStepStaff === true } : { signedIn: false });
          }
          // Which other accounts a person may sign in with, and the one-time value a sign-in carries.
          // Other accounts (Google) start here, at the app's own address, then go on to Choony's sign-in service:
          // the phone's "wants to use … to sign in" prompt names this app, not the service behind it.
          if (url.pathname === "/auth/via" && request.method === "GET") {
            if (!manifest.signInVia) return json({ ok: false, error: "not_offered" }, 404);
            const q = new URLSearchParams();
            for (const k of ["provider", "client", "state", "lang", "ret"]) { const v = url.searchParams.get(k); if (v != null && v.length <= 300) q.set(k, v); }
            return HttpServerResponse.text("", { status: 302, headers: { location: `${manifest.signInVia}&${q.toString()}`, "cache-control": "no-store" } });
          }
          if (url.pathname === "/auth/nonce" && request.method === "POST") return json({ ok: true, nonce: yield* Effect.promise(() => More.makeNonce(auth.mac)) });
          // Sign in with Apple in the iPhone or Mac app: Apple's identity token, checked here against this app's bundle id.
          if (url.pathname === "/auth/apple" && request.method === "POST") {
            const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const nonce = String(b?.nonce ?? "");
            if (!(yield* Effect.promise(() => More.nonceOk(auth.mac, nonce))) || (yield* kvGet(`nonce:${nonce}`))) return json({ ok: false, error: "expired" }, 400);
            const hashed = yield* Effect.promise(() => More.sha256hex(nonce));
            const id = yield* Effect.promise(() => More.verifyIdToken(String(b?.token ?? ""), { issuer: "https://appleid.apple.com", audiences: iapBundles, keys: More.appleKeysNow, nonce: async (n) => n === nonce || n === hashed }));
            if (!id) return json({ ok: false, error: "not_verified" }, 400);
            yield* kvPut(`nonce:${nonce}`, 1, 900);
            if (!(yield* mayEnter(id.email))) return json({ ok: false, error: "not_invited" }, 403);
            const token = yield* Effect.promise(() => auth.issue(id.email, String(b?.name ?? "")));
            return json({ ok: true, token });
          }
          // Passkeys: Face ID, Touch ID, a phone or a security key instead of an emailed link. A passkey is
          // tied to this address (its host), counts as both steps, and still meets invite-only.
          if (url.pathname.startsWith("/auth/passkey/") && request.method === "POST") {
            if (!store) return json({ ok: false, error: "unavailable" }, 404);
            const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const rpId = url.hostname, origins = [url.origin];
            const spent = (c: string) => Effect.gen(function* () { if (!c || !(yield* Effect.promise(() => More.nonceOk(auth.mac, c))) || (yield* kvGet(`nonce:${c}`))) return false; yield* kvPut(`nonce:${c}`, 1, 900); return true; });
            if (url.pathname === "/auth/passkey/options") return json({ ok: true, challenge: yield* Effect.promise(() => More.makeNonce(auth.mac)), rpId });
            if (url.pathname === "/auth/passkey/login") {
              const id = String(b?.credential?.id ?? ""), key: any = /^[\w-]{8,400}$/.test(id) ? yield* kvGet(`pk:${id}`) : null;
              if (!key) return json({ ok: false, error: "unknown_passkey" }, 400);
              if (!(yield* spent(String(b?.challenge ?? "")))) return json({ ok: false, error: "expired" }, 400);
              const r = yield* Effect.promise(() => More.passkeyAssert(b.credential, key, { challenge: More.b64urlText(String(b.challenge)), origins, rpId }));
              if (!r) return json({ ok: false, error: "not_verified" }, 400);
              yield* kvPut(`pk:${id}`, { ...key, counter: r.counter, used: Date.now() }, 3650 * 86400);
              if (!(yield* mayEnter(key.email))) return json({ ok: false, error: "not_invited" }, 403);
              const token = yield* Effect.promise(() => auth.issue(key.email, key.name, true));
              return HttpServerResponse.jsonUnsafe({ ok: true, ...(b?.client === "native" ? { token } : {}) }, { headers: { "set-cookie": auth.cookieFor(token) } });
            }
            // Adding, listing and removing one's passkeys needs the whole sign-in (both steps when two-step is on).
            const raw: any = yield* rawPerson(request);
            if (!raw || ((yield* twoStepOf(raw.email)) && !raw.twoStep)) return json({ ok: false, error: "sign_in" }, 401);
            const email = String(raw.email).toLowerCase(), mine: string[] = (yield* kvGet(`pks:${email}`)) ?? [];
            if (url.pathname === "/auth/passkey/new") {
              return json({ ok: true, challenge: yield* Effect.promise(() => More.makeNonce(auth.mac)), rp: { id: rpId, name: brandName },
                user: { id: yield* Effect.promise(() => More.passkeyUser(email)), name: email, displayName: String(raw.name || email) }, exclude: mine });
            }
            if (url.pathname === "/auth/passkey/add") {
              if (mine.length >= 10) return json({ ok: false, error: "too_many" }, 400);
              if (!(yield* spent(String(b?.challenge ?? "")))) return json({ ok: false, error: "expired" }, 400);
              const k = yield* Effect.promise(() => More.passkeyRegister(b?.credential, { challenge: More.b64urlText(String(b.challenge)), origins, rpId }));
              if (!k) return json({ ok: false, error: "not_verified" }, 400);
              if (yield* kvGet(`pk:${k.id}`)) return json({ ok: false, error: "already_added" }, 400);
              yield* kvPut(`pk:${k.id}`, { ...k, email, name: String(raw.name ?? ""), at: Date.now(), label: String(b?.label ?? "").slice(0, 60) }, 3650 * 86400);
              yield* kvPut(`pks:${email}`, [...mine, k.id], 3650 * 86400);
              return json({ ok: true, count: mine.length + 1 });
            }
            if (url.pathname === "/auth/passkey/list") {
              const keys = (yield* Effect.all(mine.map((id) => kvGet(`pk:${id}`)))).filter(Boolean);
              return json({ ok: true, passkeys: keys.map((k: any) => ({ id: k.id, at: k.at, used: k.used ?? null, label: k.label || "" })) });
            }
            if (url.pathname === "/auth/passkey/remove") {
              const id = String(b?.id ?? ""); if (!mine.includes(id)) return json({ ok: false, error: "not_yours" }, 404);
              yield* Effect.asVoid(Effect.orElseSucceed(store.delete(`pk:${id}`) as any, () => undefined));
              yield* kvPut(`pks:${email}`, mine.filter((x) => x !== id), 3650 * 86400);
              return json({ ok: true });
            }
            return json({ ok: false, error: "no such route" }, 404);
          }
          // Two-step sign-in: an authenticator app's six-digit code after the email.
          if (url.pathname.startsWith("/auth/2fa/") && request.method === "POST") {
            if (!store) return json({ ok: false, error: "unavailable" }, 404);
            const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const raw: any = yield* rawPerson(request);
            if (!raw) return json({ ok: false, error: "sign_in" }, 401);
            const email = String(raw.email).toLowerCase(), cur: any = (yield* kvGet(`2fa:${email}`)) ?? {};
            const appSecret = OWN ? sec("CHOONY_APP_SECRET") : String((rules as any).auth?.secret ?? "");
            const minute = Math.floor(Date.now() / 600000);
            if (!(yield* within(`2fa:${email}:${minute}`, 10, 600))) return json({ ok: false, error: "too_many" }, 429);
            const check = (nonce: string) => Effect.promise(async () => More.totpCheck(await More.totpSecret(appSecret, email, nonce), b?.code));
            const fresh = (twoStep: boolean) => Effect.promise(() => auth.issue(email, raw.name, twoStep));
            const reply = (token: string, body: Record<string, unknown>) => HttpServerResponse.jsonUnsafe({ ok: true, token, ...body }, { headers: { "set-cookie": auth.cookieFor(token) } });
            // A code is good once: the step it matched is kept until it has passed.
            const once = (step: number) => Effect.gen(function* () { if (yield* kvGet(`2fa-used:${email}:${step}`)) return false; yield* kvPut(`2fa-used:${email}:${step}`, 1, 120); return true; });
            if (url.pathname === "/auth/2fa/verify") {
              if (!cur.on) return json({ ok: false, error: "not_on" }, 400);
              const step = yield* check(cur.n);
              if (step == null || !(yield* once(step))) return json({ ok: false, error: "bad_code" }, 400);
              return reply(yield* fresh(true), {});
            }
            // Turning it on or off needs the whole sign-in, second step included when it is on.
            if (cur.on && !raw.twoStep) return json({ ok: false, error: "sign_in" }, 401);
            if (url.pathname === "/auth/2fa/setup") {
              const n = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
              yield* kvPut(`2fa:${email}`, { ...cur, p: n }, 400 * 86400);
              const secretBytes = yield* Effect.promise(() => More.totpSecret(appSecret, email, n));
              return json({ ok: true, uri: More.otpauth(brandName, email, secretBytes), secret: More.base32(secretBytes) });
            }
            if (url.pathname === "/auth/2fa/confirm") {
              if (!cur.p) return json({ ok: false, error: "setup_first" }, 400);
              const step = yield* check(cur.p);
              if (step == null || !(yield* once(step))) return json({ ok: false, error: "bad_code" }, 400);
              yield* kvPut(`2fa:${email}`, { on: true, n: cur.p, at: Date.now() }, 3650 * 86400);
              return reply(yield* fresh(true), { on: true });
            }
            if (url.pathname === "/auth/2fa/off") {
              if (!cur.on) return json({ ok: true, on: false });
              const step = yield* check(cur.n);
              if (step == null || !(yield* once(step))) return json({ ok: false, error: "bad_code" }, 400);
              if (store) yield* Effect.asVoid(Effect.orElseSucceed(store.delete(`2fa:${email}`) as any, () => undefined));
              return reply(yield* fresh(false), { on: false });
            }
            return json({ ok: false, error: "no such route" }, 404);
          }
          if (url.pathname === "/auth/start" && request.method === "POST") {
            const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
            if (OWN) {
              // The same limits the hosted relay keeps: 4 links per address per 10 minutes, 200 per hour for the app.
              const e = String(body?.email ?? "").trim().toLowerCase().slice(0, 200), now = Math.floor(Date.now() / 1000);
              if (!(yield* within(`mail:${e}:${Math.floor(now / 600)}`, 4, 600)) || !(yield* within(`mail:app:${Math.floor(now / 3600)}`, 200, 3600))) return json({ ok: false, error: "too_many" }, 429);
            }
            // Invite-only: no link or code goes to an address the owner has not let in (said plainly, so a
            // person who mistyped knows; whether an address is invited is not a secret worth a silent reply).
            if (INVITE && !(yield* mayEnter(String(body?.email ?? "").trim()))) return json({ ok: false, error: "not_invited" }, 403);
            // A native app (iPhone, Mac) asks for a code by email instead of a link: it cannot take the link's cookie.
            const r = yield* Effect.promise(() => body?.client === "native" ? auth.startCode(body, lang) : auth.start(body, lang));
            return json(r, r.ok ? 200 : r.error === "too_many" ? 429 : 400);
          }
          if (url.pathname === "/auth/code" && request.method === "POST") {
            const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            // Guesses are counted where the app has a store (own keys); the code is long enough to need no count elsewhere.
            const e = String(body?.email ?? "").trim().toLowerCase().slice(0, 200), now = Math.floor(Date.now() / 1000);
            if (!(yield* within(`code:${e}:${Math.floor(now / 600)}`, 8, 600))) return json({ ok: false, error: "too_many" }, 429);
            const token = yield* Effect.promise(() => auth.verifyCode(body));
            return token ? json({ ok: true, token }) : json({ ok: false, error: "bad_code" }, 400);
          }
          if (url.pathname === "/auth/link" && request.method === "GET") {
            const cookie = yield* Effect.promise(() => auth.link(url.searchParams));
            return HttpServerResponse.text("", { status: 302, headers: { location: cookie ? "/" : "/?signin=expired", ...(cookie ? { "set-cookie": cookie } : {}) } });
          }
          // From the phone app (bearer session): a one-minute link that opens this page signed in.
          if (url.pathname === "/auth/handoff" && request.method === "POST") {
            const h = yield* Effect.promise(() => auth.handoff(sessionCookies(request.cookies, request.headers["authorization"])));
            return h ? json({ ok: true, path: `/auth/enter?h=${encodeURIComponent(h)}` }) : json({ ok: false, error: "sign_in" }, 401);
          }
          if (url.pathname === "/auth/enter" && request.method === "GET") {
            const cookie = yield* Effect.promise(() => auth.enter(url.searchParams.get("h") ?? ""));
            return HttpServerResponse.text("", { status: 302, headers: { location: cookie ? "/" : "/?signin=expired", "cache-control": "no-store", "referrer-policy": "no-referrer", ...(cookie ? { "set-cookie": cookie } : {}) } });
          }
          if (url.pathname === "/auth/out" && request.method === "POST")
            return HttpServerResponse.jsonUnsafe({ ok: true }, { headers: { "set-cookie": auth.signOut() } });
          return json({ error: "no such route" }, 404);
        }
        // The team: only the owner reads or changes who holds which role; nobody can give themselves one.
        if (url.pathname === "/api/team" && teamKv) {
          const me = signIn && auth ? yield* who(request) : null;
          if (!me) return json({ ok: false, error: "sign_in" }, 401);
          if (!isOwner(me)) return json({ ok: false, error: "owner_only" }, 403);
          const team = yield* teamOf();
          if (request.method === "POST") {
            const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const e = String(b?.email ?? "").trim().toLowerCase();
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return json({ ok: false, error: "bad_email" }, 400);
            const rs = (Array.isArray(b?.roles) ? b.roles : []).filter((r: unknown) => typeof r === "string" && ROLES.includes(r));
            if (rs.length) team[e] = rs; else delete team[e];
            yield* Effect.orElseSucceed(teamKv.put("team", JSON.stringify(team)) as any, () => undefined);
          }
          return json({ ok: true, roles: ROLES, team: Object.entries(team).map(([email, roles]) => ({ email, roles })) });
        }
        const a = url.pathname.match(/^\/assets\/([a-z]+)$/);
        if (a && assetFiles.has(a[1])) {
          const f = assetFiles.get(a[1])!;
          return HttpServerResponse.uint8Array(f.bytes, { headers: { "content-type": f.type, "cache-control": "public, max-age=86400" } });
        }
        // ---------- Tickets: a QR code per booking, check-in at the door, calendars ----------
        const baseOf = () => { if (origin) return origin; const host = String(request.headers["host"] ?? ""); return `${/^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https"}://${host}`; };
        const tk = url.pathname.match(/^\/t\/([A-Za-z0-9]{10})$/);
        if (tk && request.method === "GET") return HttpServerResponse.text("", { status: 302, headers: { location: `/?ticket=${More.cleanTicket(tk[1])}`, "referrer-policy": "no-referrer" } });
        if (url.pathname === "/api/tickets" && TICKETS && auth) {
          const person = yield* who(request);
          if (!person) return json({ ok: false, error: "sign_in" }, 401);
          const { rows, events } = yield* ticketRows();
          const mine = rows.filter((r: any) => String(r?.[TICKETS.who]) === String(person.handle));
          const out: any[] = [];
          for (const r of mine) { const code = yield* Effect.promise(() => More.ticketCode(auth.mac, TICKETS, r)); out.push({ code, ...More.ticketView(TICKETS, r, events), admitted: ((yield* kvGet(`in:${code}`)) as any)?.at ?? null, row: undefined }); }
          // The person's own calendar address: their tickets, kept up to date by the calendar app.
          const feed = (yield* Effect.promise(() => auth.mac(`cal|${person.email}`))).slice(0, 32);
          if (!(yield* kvGet(`cal:${feed}`))) yield* kvPut(`cal:${feed}`, { h: person.handle }, 400 * 86400);
          return json({ ok: true, tickets: out.sort((a, b) => (a.at ?? 0) - (b.at ?? 0)), calendar: `${baseOf()}/api/calendar/${feed}.ics` });
        }
        const tq = url.pathname.match(/^\/api\/ticket\/([A-Za-z0-9]{10})(\.png|\.svg|\.ics|\.pkpass)?$/);
        if (tq && request.method === "GET" && TICKETS) {
          const code = More.cleanTicket(tq[1]);
          if (tq[2] === ".png" || tq[2] === ".svg") {
            // The code itself, not the booking: a QR of the ticket's address. Anyone holding the code can see it.
            const link = `${baseOf()}/t/${code}`;
            return tq[2] === ".svg" ? HttpServerResponse.text(qrSvg(link), { headers: { "content-type": "image/svg+xml", "cache-control": "private, max-age=86400" } })
              : HttpServerResponse.uint8Array(yield* Effect.promise(() => qrPng(link)), { headers: { "content-type": "image/png", "cache-control": "private, max-age=86400" } });
          }
          if (!(yield* within(`tk:${Math.floor(Date.now() / 60000)}`, 600, 60))) return json({ ok: false, error: "too_many" }, 429);
          const t: any = yield* findTicket(code);
          if (tq[2] === ".ics") {
            if (!t || t.at == null) return json({ ok: false, error: "no_ticket" }, 404);
            return HttpServerResponse.text(More.ics(brandName, [{ uid: code, title: t.title || brandName, at: t.at, end: t.end, url: `${baseOf()}/t/${code}` }]), { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="${code}.ics"` } });
          }
          // Apple Wallet: Choony's backend checks this app and signs the pass with Choony's Pass Type ID.
          if (tq[2] === ".pkpass") {
            const ha = (rules as any).auth;
            if (!t) return json({ ok: false, error: "no_ticket" }, 404);
            if (OWN || !ha?.secret || !ha?.relay) return json({ ok: false, error: "wallet_unavailable" }, 404);
            const lang = ["en", "fr", "es"].includes(url.searchParams.get("lang") ?? "") ? url.searchParams.get("lang") : More.appLangs((rules as any).ui)[0];
            const raw = JSON.stringify({ project: ha.project, at: Math.floor(Date.now() / 1000), pass: { serial: code, title: t.title || brandName, org: brandName, at: t.at, detail: t.detail || "", who: t.who, url: `${baseOf()}/t/${code}`, accent: brandAccent, lang } });
            const sig = yield* Effect.promise(() => sign(ha.secret, raw));
            const r: any = yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-pass"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then((x) => x.json(), () => ({})));
            if (!r?.pkpass) return json({ ok: false, error: r?.error === "not_configured" ? "wallet_unavailable" : "pass_failed" }, r?.error === "not_configured" ? 404 : 502);
            return HttpServerResponse.uint8Array(Uint8Array.from(atob(r.pkpass), (c) => c.charCodeAt(0)), { headers: { "content-type": "application/vnd.apple.pkpass", "content-disposition": `attachment; filename="${code}.pkpass"`, "cache-control": "private, no-store" } });
          }
          if (!t) return json({ ok: true, valid: false });
          const inn: any = yield* kvGet(`in:${code}`);
          return json({ ok: true, valid: true, code, title: t.title, at: t.at, who: t.who, count: t.count, admitted: inn?.at ?? null });
        }
        if (url.pathname === "/api/checkin" && request.method === "POST" && TICKETS) {
          const person = yield* who(request);
          if (!(yield* mayCheckIn(person))) return json({ ok: false, error: person ? "owner_only" : "sign_in" }, person ? 403 : 401);
          const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const code = More.cleanTicket(String(b?.code ?? "").replace(/^.*\/t\//, ""));
          const t: any = yield* findTicket(code);
          if (!t) return json({ ok: false, error: "not_a_ticket" }, 404);
          const was: any = yield* kvGet(`in:${code}`);
          if (was) return json({ ok: false, error: "already_in", at: was.at, title: t.title, who: t.who, count: t.count }, 409);
          yield* kvPut(`in:${code}`, { at: Date.now(), by: person.handle }, 400 * 86400);
          return json({ ok: true, title: t.title, who: t.who, count: t.count, at: Date.now() });
        }
        // Who came and who did not, per event, for the person at the door and the back office.
        // Which seats are taken for one show (seat ids only, never who holds them), for the seat map.
        if (url.pathname === "/api/seats" && request.method === "GET") {
          const sm = (seatMaps.get(url.searchParams.get("c") ?? "") ?? []).find((x) => x.field === url.searchParams.get("f"));
          if (!sm) return json({ ok: false, error: "no such seat map" }, 404);
          const input = Object.fromEntries(Object.values(sm.match).map((f) => [f, url.searchParams.get(f) ?? ""]));
          return json({ ok: true, taken: More.seatsTaken(sm, yield* readList(sm.view, sm.list), input) });
        }
        if (url.pathname === "/api/checkins" && TICKETS && auth) {
          const person = yield* who(request);
          if (!(yield* mayCheckIn(person))) return json({ ok: false, error: person ? "owner_only" : "sign_in" }, person ? 403 : 401);
          const { rows, events } = yield* ticketRows(), out: any[] = [];
          for (const r of rows) { const code = yield* Effect.promise(() => More.ticketCode(auth.mac, TICKETS, r)); out.push({ code, ...More.ticketView(TICKETS, r, events), admitted: ((yield* kvGet(`in:${code}`)) as any)?.at ?? null }); }
          return json({ ok: true, tickets: out.map(({ row, ...x }: any) => x) });
        }
        const cal = url.pathname.match(/^\/api\/calendar\/([a-f0-9]{32})\.ics$/);
        if (cal && TICKETS && auth) {
          const f: any = yield* kvGet(`cal:${cal[1]}`);
          if (!f) return json({ ok: false, error: "no_calendar" }, 404);
          const { rows, events } = yield* ticketRows(), items: any[] = [];
          for (const r of rows) if (String(r?.[TICKETS.who]) === String(f.h)) { const v = More.ticketView(TICKETS, r, events); if (v.at != null) items.push({ uid: yield* Effect.promise(() => More.ticketCode(auth.mac, TICKETS, r)), title: v.title || brandName, at: v.at, end: v.end! }); }
          return HttpServerResponse.text(More.ics(brandName, items.map((x) => ({ ...x, url: `${baseOf()}/t/${x.uid}` }))), { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=900" } });
        }
        const v = url.pathname.match(/^\/api\/view\/([A-Za-z0-9_]+)\/([^/]+)$/);
        if (v && request.method === "GET") {
          if (!viewNames.has(v[1])) return json({ error: "no such view" }, 404);
          return yield* Effect.gen(function* () {
            const client: any = yield* AppApi.clientInProcess;
            const state = yield* client[v[1]].get(decodeURIComponent(v[2]));
            // Lists marked owner, private or mine are not readable by everyone (and "mine" returns only your rows).
            const person = signIn && auth ? yield* who(request) : null;
            const r = viewFor(viewAccess.get(v[1]), state, person, isOwner(person), yield* heldBy(person?.email));
            return r.status === 200 ? json({ ok: true, state: r.state }) : json({ ok: false, error: r.status === 401 ? "sign_in" : "owner_only" }, r.status);
          }).pipe(
            Effect.provide(services),
            Effect.catch((e: any) => Effect.succeed(json({ ok: false, error: String(e?._tag ?? e?.message ?? e) }, 400))),
            Effect.scoped,
          ) as Effect.Effect<HttpServerResponse.HttpServerResponse>;
        }
        // ---------- Notifications: the service worker, the app's public key, a device's subscription, its inbox ----------
        if (url.pathname === "/sw.js" && request.method === "GET") return HttpServerResponse.text(SW_JS, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "service-worker-allowed": "/" } });
        // A person's number for text reminders (only where the owner pays for them): stored for that person alone.
        if (url.pathname === "/api/sms" && store && signIn) {
          const person = yield* who(request);
          if (!person) return json({ ok: false, error: "sign_in" }, 401);
          const k = `sms:${person.email.toLowerCase()}`;
          if (request.method === "GET") { const n: any = yield* kvGet(k); return json({ ok: true, on: (rules as any).auth?.sms === true, phone: n?.phone ?? "" }); }
          const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          if (b?.phone === "" || b?.off === true) { yield* Effect.asVoid(Effect.orElseSucceed(store.delete(k) as any, () => undefined)); return json({ ok: true, phone: "" }); }
          const phone = More.cleanPhone(b?.phone);
          if (!phone) return json({ ok: false, error: "bad_number" }, 400);
          yield* kvPut(k, { phone, at: Date.now() }, 3650 * 86400);
          return json({ ok: true, phone });
        }
        if (url.pathname === "/api/push" && store && signIn) {
          if (request.method === "GET") {
            const jwk = yield* vapidKey(), me = yield* who(request), cur: any = me ? (yield* kvGet(`push:${me.email.toLowerCase()}`)) ?? {} : null;
            // A signed-in person sees which of their own devices get notifications (so a device can say on or off).
            return json({ ok: true, publicKey: jwk ? More.vapidPublic(jwk) : "", ...(cur ? { mine: { web: (cur.web ?? []).map((s: any) => s.endpoint), apns: (cur.apns ?? []).map((a: any) => a.t), fcm: (cur.fcm ?? []).map((a: any) => a.t) } } : {}) });
          }
          const person = yield* who(request);
          if (!person) return json({ ok: false, error: "sign_in" }, 401);
          const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const k = `push:${person.email.toLowerCase()}`, cur: any = (yield* kvGet(k)) ?? { web: [], expo: [] };
          if (b?.off === true) { yield* kvPut(k, { web: (cur.web ?? []).filter((s: any) => s.endpoint !== b?.endpoint), expo: (cur.expo ?? []).filter((x: string) => x !== b?.expo), apns: (cur.apns ?? []).filter((a: any) => a.t !== String(b?.apns?.token ?? "").toLowerCase()), fcm: (cur.fcm ?? []).filter((a: any) => a.t !== String(b?.android?.token ?? "")) }, 400 * 86400); return json({ ok: true }); }
          const apns = b?.apns ? More.cleanApns(b.apns, iapBundles) : null, fcm = b?.android ? More.cleanFcm(b.android, iapBundles) : null;
          const sub = b?.web ? More.cleanSubscription(b.web) : null;
          if (sub) cur.web = [...(cur.web ?? []).filter((s: any) => s.endpoint !== sub.endpoint), sub].slice(-5);
          else if (More.isExpoToken(b?.expo)) cur.expo = [...(cur.expo ?? []).filter((x: string) => x !== b.expo), b.expo].slice(-5);
          else if (apns) cur.apns = [...(cur.apns ?? []).filter((a: any) => a.t !== apns.t), apns].slice(-5);
          else if (fcm) cur.fcm = [...(cur.fcm ?? []).filter((a: any) => a.t !== fcm.t), fcm].slice(-5);
          else return json({ ok: false, error: "bad_subscription" }, 400);
          yield* kvPut(k, cur, 400 * 86400);
          return json({ ok: true, devices: (cur.web?.length ?? 0) + (cur.expo?.length ?? 0) + (cur.apns?.length ?? 0) + (cur.fcm?.length ?? 0) });
        }
        if (url.pathname === "/api/push/inbox" && store && signIn) {
          const person = yield* who(request);
          if (!person) return json({ ok: true, items: [] });
          const k = `inbox:${person.email.toLowerCase()}`, items: any[] = (yield* kvGet(k)) ?? [];
          if (items.length) yield* kvPut(k, [], 14 * 86400);
          return json({ ok: true, items });
        }
        // Gift cards: on when the owner turns them on, at the amounts they chose.
        if (url.pathname === "/api/gift" && prices.size) {
          const g: any = ((yield* settingsOf()) as any).gift ?? {}, amounts = More.giftAmounts(g.amounts);
          if (request.method === "GET") return json({ ok: true, on: g.on === true && amounts.length > 0, amounts, currency: PRICE_CUR });
          if (!(g.on === true && amounts.length)) return json({ ok: false, error: "no_gift_cards" }, 404);
          const person = yield* who(request);
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const cents = Math.round(Number(b?.amount)), to = String(b?.to ?? "").trim().toLowerCase(), lang = ["en", "fr", "es"].includes(b?.lang) ? b.lang : "en";
          if (!amounts.includes(cents)) return json({ ok: false, error: "bad_amount" }, 400);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return json({ ok: false, error: "bad_email" }, 400);
          const input = { amount: cents, to, from: String(b?.from ?? person?.name ?? "").replace(/[<>\r\n]/g, "").slice(0, 60), message: String(b?.message ?? "").slice(0, 500) };
          const label = ({ en: "Gift card", fr: "Carte-cadeau", es: "Tarjeta regalo" } as Record<string, string>)[lang]!;
          if (OWN) {
            if (!store) return json({ ok: false, error: "payments_unavailable" }, 404);
            const id = crypto.randomUUID().replace(/-/g, "");
            yield* kvPut(`pay:${id}`, { command: "__gift", input, amount: cents, currency: PRICE_CUR, label, email: person?.email ?? "", lang, status: "pending", at: Date.now() }, 400 * 86400);
            const s = yield* Effect.promise(() => stripe(sec, "POST", "/v1/checkout/sessions", { mode: "payment", payment_method_types: ["card"],
              line_items: [{ quantity: 1, price_data: { currency: PRICE_CUR, unit_amount: cents, product_data: { name: `${appTitle}: ${label}` } } }], customer_email: person?.email || undefined,
              metadata: { choony: "app-pay", pay: id }, payment_intent_data: { metadata: { choony: "app-pay", pay: id } }, success_url: `${origin}/?paid=${id}`, cancel_url: `${origin}/` }, `gift-${id}`).then((x) => String(x.url), () => ""));
            return s ? json({ url: s }) : json({ ok: false, error: "payments_unavailable" }, 502);
          }
          const ha = (rules as any).auth;
          if (!ha?.secret || !ha?.relay) return json({ ok: false, error: "payments_unavailable" }, 404);
          const raw = JSON.stringify({ project: ha.project, command: "__gift", input, amount: cents, currency: PRICE_CUR, label, email: person?.email, lang, at: Math.floor(Date.now() / 1000) });
          const sig = yield* Effect.promise(() => sign(ha.secret, raw));
          const r = yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-pay"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(async (x) => ({ status: x.status, j: (await x.json().catch(() => ({}))) as any }), () => ({ status: 502, j: { ok: false, error: "payments_unavailable" } as any })));
          return json(r.j, r.status);
        }
        // A member manages or cancels their membership on Stripe's own page.
        if (url.pathname === "/api/membership" && request.method === "POST") {
          const person = yield* who(request);
          if (!person) return json({ ok: false, error: "sign_in" }, 401);
          const ha = (rules as any).auth;
          if (OWN) {
            const cust: any = yield* kvGet(`cust:${person.email.toLowerCase()}`);
            if (!cust) return json({ ok: false, error: "no_membership" }, 404);
            const r = yield* Effect.promise(() => stripe(sec, "POST", "/v1/billing_portal/sessions", { customer: String(cust), return_url: `${origin}/` }).then((x) => String(x.url), () => ""));
            return r ? json({ ok: true, url: r }) : json({ ok: false, error: "payments_unavailable" }, 502);
          }
          if (!ha?.secret || !ha?.relay) return json({ ok: false, error: "payments_unavailable" }, 404);
          const raw = JSON.stringify({ project: ha.project, at: Math.floor(Date.now() / 1000), email: person.email });
          const sig = yield* Effect.promise(() => sign(ha.secret, raw));
          const r = yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-portal"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(async (x) => ({ status: x.status, j: (await x.json().catch(() => ({}))) as any }), () => ({ status: 502, j: { ok: false, error: "payments_unavailable" } as any })));
          return json(r.j, r.status);
        }
        const pay = url.pathname.match(/^\/api\/pay\/([A-Za-z0-9_]+)$/);
        if (pay && request.method === "POST") {
          const a = (rules as any).auth;
          if (!prices.get(pay[1]) || !byTag.get(pay[1]) || !(OWN ? store : a?.secret)) return json({ error: "this action has no price" }, 404);
          const person = signIn && auth ? yield* who(request) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const q = yield* quote(pay[1], body, person);
          if (!q.ok) return json({ ok: false, error: q.error }, q.status);
          const { input } = q, price = q.price;
          let { amount, label } = q, code: string | undefined, off = 0;
          const lang0 = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
          // A discount code: checked here against the owner's codes, taken off before Stripe sees the price.
          if (body?.code) {
            if (price.every) return json({ ok: false, error: "code_not_for_membership" }, 400);
            const d = More.discount((yield* kvGet("codes")) ?? [], body.code, amount);
            if (d && !d.ok) return json({ ok: false, error: d.error }, 400);
            if (d?.ok) { code = d.code; off = d.off; amount -= d.off; label = `${label} (${d.code})`.slice(0, 80); }
          }
          // Free with the code (or under what a card can be charged): the action runs now, no card.
          if (code && amount < 50) {
            const out = yield* runPaid({ command: pay[1], input, ...(person?.email ? { email: person.email } : {}), lang: lang0, code, off });
            if (out.ok && OWN) yield* indexOrder({ id: crypto.randomUUID().replace(/-/g, ""), at: Date.now(), email: person?.email ?? "", currency: price.currency, amount: 0, refunded: 0, items: [{ label, amount: 0 }], status: "free" });
            return out.ok ? json({ ok: true, free: true }) : out.refused ? json({ ok: false, refused: out.refused }, 400) : json({ ok: false, error: out.error ?? "failed" }, 500);
          }
          if (OWN && price.every) {
            // A membership on the owner's own Stripe: charged each month or year until cancelled.
            if (!(yield* within(`pay:app:${Math.floor(Date.now() / 3600000)}`, 120, 3600))) return json({ ok: false, error: "too_many" }, 429);
            const id = crypto.randomUUID().replace(/-/g, "");
            yield* kvPut(`pay:${id}`, { command: pay[1], input, amount, currency: price.currency, label, email: person?.email ?? "", lang: lang0, status: "pending", every: price.every, at: Date.now() }, 3650 * 86400);
            const s = yield* Effect.promise(() => stripe(sec, "POST", "/v1/checkout/sessions", {
              mode: "subscription",
              line_items: [{ quantity: 1, price_data: { currency: String(price.currency || "usd").toLowerCase(), unit_amount: amount, recurring: { interval: price.every }, product_data: { name: `${appTitle}: ${label || pay[1]}`.slice(0, 120) }, ...(shop.tax ? { tax_behavior: "exclusive" } : {}) } }],
              ...(shop.tax ? { automatic_tax: { enabled: true } } : {}),
              customer_email: person?.email || undefined,
              metadata: { choony: "app-pay", pay: id }, subscription_data: { metadata: { choony: "app-sub", pay: id } },
              success_url: `${origin}/?paid=${id}`, cancel_url: `${origin}/`,
            }, `checkout-${id}`).then((x) => ({ ok: true as const, url: String(x.url) }), (e) => ({ ok: false as const, error: String(e?.message ?? e) })));
            if (!s.ok) console.error("checkout failed", s.error);
            return s.ok ? json({ url: s.url }) : json({ ok: false, error: "payments_unavailable" }, 502);
          }
          if (OWN) {
            // Own keys: a Stripe Checkout on the owner's account. What is being bought is kept here
            // (KV) under a random id; Stripe only carries the id back in its "paid" message.
            if (!(yield* within(`pay:app:${Math.floor(Date.now() / 3600000)}`, 120, 3600))) return json({ ok: false, error: "too_many" }, 429);
            const id = crypto.randomUUID().replace(/-/g, ""), lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
            yield* kvPut(`pay:${id}`, { command: pay[1], input, amount, currency: price.currency, label, email: person?.email ?? "", lang, status: "pending", at: Date.now(), ...(code ? { code, off } : {}) }, 400 * 86400);
            const s = yield* Effect.promise(() => stripe(sec, "POST", "/v1/checkout/sessions", {
              mode: "payment", payment_method_types: ["card"],
              line_items: [{ quantity: 1, price_data: { currency: String(price.currency || "usd").toLowerCase(), unit_amount: amount, product_data: { name: `${appTitle}: ${label || pay[1]}`.slice(0, 120) }, ...(shop.tax ? { tax_behavior: "exclusive" } : {}) } }],
              ...(shop.tax ? { automatic_tax: { enabled: true } } : {}),
              ...(shop.shipping?.length ? { shipping_address_collection: { allowed_countries: shop.shipping.slice(0, 50) } } : {}),
              customer_email: person?.email || undefined,
              metadata: { choony: "app-pay", pay: id }, payment_intent_data: { metadata: { choony: "app-pay", pay: id } },
              success_url: `${origin}/?paid=${id}`, cancel_url: `${origin}/`,
            }, `checkout-${id}`).then((x) => ({ ok: true as const, url: String(x.url) }), (e) => ({ ok: false as const, error: String(e?.message ?? e) })));
            if (!s.ok) console.error("checkout failed", s.error);
            return s.ok ? json({ url: s.url }) : json({ ok: false, error: "payments_unavailable" }, 502);
          }
          const raw = JSON.stringify({ project: a.project, command: pay[1], input, amount, currency: price.currency, label, email: person?.email, lang: lang0, at: Math.floor(Date.now() / 1000), ...(code ? { code, off } : {}), ...(price.every ? { every: price.every } : {}) });
          const sig = yield* Effect.promise(() => sign(a.secret, raw));
          const r = yield* Effect.promise(() => fetch(a.relay.replace(/\/app-mail$/, "/app-pay"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(async (x) => ({ status: x.status, j: await x.json().catch(() => ({})) as any })));
          return json(r.j, r.status);
        }
        if (url.pathname.startsWith("/api/owner/")) {
          // The owner's back office: orders and refunds (own keys), checked against the owner's email.
          const person = auth ? yield* who(request) : null;
          if (!isOwner(person)) return json({ ok: false, error: person ? "owner_only" : "sign_in" }, person ? 403 : 401);
          // Hosted on choony.app: the payments live in Choony's backend; ask it, signed with this app's secret.
          const ha = (rules as any).auth;
          const hosted = (path: string, extra: Record<string, unknown>) => Effect.promise(async () => {
            const raw = JSON.stringify({ project: ha.project, at: Math.floor(Date.now() / 1000), ...extra });
            const sig = await sign(ha.secret, raw);
            return fetch(ha.relay.replace(/\/app-mail$/, path), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw })
              .then(async (x) => ({ status: x.status, j: (await x.json().catch(() => ({}))) as any }), () => ({ status: 502, j: { ok: false, error: "unreachable" } as any }));
          });
          if (url.pathname === "/api/owner/orders" && !OWN && ha?.secret && ha?.relay) { const r = yield* hosted("/app-orders", {}); return json({ ok: r.status === 200, live: true, orders: r.j?.orders ?? [] }, r.status === 200 ? 200 : 502); }
          if (url.pathname === "/api/owner/refund" && request.method === "POST" && !OWN && ha?.secret && ha?.relay) {
            const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const id = String(b?.id ?? "");
            if (!/^[a-z0-9]{15}$/.test(id)) return json({ ok: false, error: "no such payment" }, 404);
            const r = yield* hosted("/app-refund", { pay: id });
            return json(r.j, r.status);
          }
          if (url.pathname === "/api/owner/orders") return json({ ok: true, live: OWN, orders: OWN ? ((yield* kvGet("orders")) ?? []) : [] });
          if (url.pathname === "/api/owner/refund" && request.method === "POST" && OWN && store) {
            const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const id = String(b?.id ?? ""), row: any = /^[a-f0-9]{32}$/.test(id) ? yield* kvGet(`pay:${id}`) : null;
            if (!row?.intent) return json({ ok: false, error: "no such payment" }, 404);
            const list: any[] = (yield* kvGet("orders")) ?? [], o = list.find((x) => x.id === id);
            const left = Number(row.amount) - Number(o?.refunded ?? 0);
            if (!(left > 0)) return json({ ok: false, error: "already refunded" }, 400);
            const ok = yield* Effect.promise(() => stripe(sec, "POST", "/v1/refunds", { payment_intent: row.intent, amount: left, metadata: { choony: "app-pay", pay: id, reason: "owner" } }, `owner-refund-${id}-${left}`).then(() => true, () => false));
            if (!ok) return json({ ok: false, error: "refund_failed" }, 502);
            if (o) yield* indexOrder({ ...o, refunded: Number(row.amount), status: "refunded" });
            return json({ ok: true, refunded: left });
          }
          if (!store) return json({ ok: false, error: "not found" }, 404);
          // Discount codes: the owner makes them; a buyer types one before paying.
          if (url.pathname === "/api/owner/codes") {
            const codes: More.Code[] = (yield* kvGet("codes")) ?? [];
            if (request.method === "POST") {
              const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
              if (b?.action === "off" || b?.action === "on") {
                const c = codes.find((x) => x.code === More.cleanCode(b?.code));
                if (!c) return json({ ok: false, error: "code_unknown" }, 404);
                c.off = b.action === "off";
              } else {
                const c = More.newCode(b);
                if (typeof c === "string") return json({ ok: false, error: c }, 400);
                if (codes.some((x) => x.code === c.code)) return json({ ok: false, error: "code_taken" }, 409);
                if (codes.length >= 200) return json({ ok: false, error: "too_many" }, 400);
                codes.push(c);
              }
              yield* kvPut("codes", codes, 3650 * 86400);
            }
            return json({ ok: true, codes });
          }
          // Invite-only: the emails the owner lets in (staff with a role are in already).
          if (url.pathname === "/api/owner/invites") {
            let list = yield* invitedOf();
            if (request.method === "POST") {
              const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
              const emails = String(b?.email ?? "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
              if (!emails.length || emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) return json({ ok: false, error: "bad_email" }, 400);
              if (b?.remove === true) list = list.filter((x) => !emails.includes(x));
              else {
                const added = emails.filter((e) => !list.includes(e));
                list = [...list, ...added].slice(0, 5000);
                // Each new person hears that they may sign in, with the app's address.
                if (b?.tell !== false) for (const e of added.slice(0, 50)) yield* Effect.promise(() => notifyMail({ to: "me", email: e, line: `You're invited to ${brandName}`, fields: { app: origin || brandName }, lang: ["en", "fr", "es"].includes(b?.lang) ? b.lang : "en" }));
              }
              yield* kvPut("invited", list, 3650 * 86400);
            }
            return json({ ok: true, invite: INVITE, invited: list });
          }
          // A message to everyone booked on one event (or to everyone with a ticket), with their money back if the owner says so.
          if (url.pathname === "/api/owner/message" && request.method === "POST" && TICKETS && auth) {
            const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const subject = String(b?.subject ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 120), text = String(b?.body ?? "").trim().slice(0, 2000);
            if (!subject || !text) return json({ ok: false, error: "subject_and_message" }, 400);
            if (!(yield* within(`msg:${Math.floor(Date.now() / 3600000)}`, 5, 3600))) return json({ ok: false, error: "too_many" }, 429);
            const { rows, events } = yield* ticketRows();
            const picked = rows.filter((r: any) => { const v = More.ticketView(TICKETS, r, events); return b?.event === "all" || `${v.title}|${v.at ?? ""}` === String(b?.event ?? ""); });
            const lang = ["en", "fr", "es"].includes(b?.lang) ? b.lang : "en";
            let sent = 0, refunded = 0, failed = 0;
            const seen = new Set<string>();
            for (const r of picked.slice(0, 500)) {
              const h = String(r?.[TICKETS.who] ?? ""), to: any = yield* kvGet(`who:${h}`);
              if (to?.e && !seen.has(to.e)) { seen.add(to.e); yield* Effect.promise(() => notifyMail({ to: "me", email: String(to.e), line: subject, fields: {}, lang, body: text, text: "message" })); sent++; }
              // The payment for this booking, found the way a cancel finds it (the fields the two share).
              if (b?.refund === true) for (const [cmd, list] of refundsFor) for (const x of list) {
                const k = `paid:${yield* Effect.promise(() => More.matchKey(cmd, x.fields, r))}`, ref: any = yield* kvGet(k);
                if (ref && !ref.refunded) { const ok = yield* refundRef(ref); if (ok) { refunded++; yield* kvPut(k, { ...ref, refunded: true }, 86400); } else failed++; }
              }
            }
            return json({ ok: true, sent, refunded, failed, bookings: picked.length });
          }
          if (url.pathname === "/api/owner/settings") {
            const cur: any = yield* settingsOf();
            if (request.method === "POST") {
              const b: any = yield* Effect.orElseSucceed(request.json, () => ({}));
              if (typeof b?.twoStepStaff === "boolean") cur.twoStepStaff = b.twoStepStaff;
              if (b?.gift && typeof b.gift === "object") cur.gift = { on: b.gift.on === true, amounts: More.giftAmounts(b.gift.amounts) };
              yield* kvPut("settings", cur, 3650 * 86400);
            }
            return json({ ok: true, settings: cur });
          }
          return json({ ok: false, error: "not found" }, 404);
        }
        if (url.pathname === "/api/checkout" && request.method === "POST") {
          // A basket: several priced items in one Stripe Checkout (own keys only). Every line is
          // checked and priced on the server exactly like a single payment; the page only says
          // which items and how many.
          const ha = (rules as any).auth;
          if (OWN ? !store : !(ha?.secret && ha?.relay)) return json({ ok: false, error: "payments_unavailable" }, 404);
          const person = signIn && auth ? yield* who(request) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const lines: any[] = Array.isArray(body?.lines) ? body.lines : [];
          if (!lines.length || lines.length > 20) return json({ ok: false, error: "please check this" }, 400);
          const priced: { command: string; input: any; amount: number; label: string; currency: string }[] = [];
          for (let i = 0; i < lines.length; i++) {
            const tag = String(lines[i]?.command ?? "");
            if (!prices.get(tag)?.cart) return json({ ok: false, error: "please check this", line: i }, 400);
            const q = yield* quote(tag, lines[i]?.body ?? {}, person);
            if (!q.ok) return json({ ok: false, error: q.error, line: i }, q.status);
            priced.push({ command: tag, input: q.input, amount: q.amount, label: q.label, currency: String(q.price.currency || "usd").toLowerCase() });
          }
          if (new Set(priced.map((x) => x.currency)).size > 1) return json({ ok: false, error: "please check this" }, 400);
          let total = priced.reduce((n, x) => n + x.amount, 0), code: string | undefined, off = 0;
          if (total > 5_000_000) return json({ ok: false, error: "please check this" }, 400);
          // A discount code over the whole basket, spread over its lines so a refund of one line stays fair.
          if (body?.code) {
            const d = More.discount((yield* kvGet("codes")) ?? [], body.code, total);
            if (d && !d.ok) return json({ ok: false, error: d.error }, 400);
            if (d?.ok && d.off > 0) {
              code = d.code; off = d.off;
              const cut = More.spread(priced.map((x) => x.amount), d.off);
              priced.forEach((x, i) => { x.amount = cut[i]!; x.label = `${x.label} (${d.code})`.slice(0, 80); });
              total -= d.off;
            }
          }
          if (code && total < 50) {
            const lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
            let done = 0;
            for (const [i, x] of priced.entries()) { const r = yield* runPaid({ command: x.command, input: x.input, ...(person?.email ? { email: person.email } : {}), lang, quiet: true, ...(i === 0 ? { code, off } : {}) }); if (r.ok) done++; }
            if (OWN) yield* indexOrder({ id: crypto.randomUUID().replace(/-/g, ""), at: Date.now(), email: person?.email ?? "", currency: priced[0]!.currency, amount: 0, refunded: 0, items: priced.map((x) => ({ label: x.label, amount: 0 })), status: "free" });
            return json({ ok: done > 0, free: true, done, total: 0 }, done > 0 ? 200 : 400);
          }
          if (!OWN) {
            // Hosted on choony.app: the backend opens one Checkout for every line and, once it is paid,
            // runs each line here through /api/paid; a refused line is refunded by itself.
            const raw = JSON.stringify({ project: ha.project, lines: priced.map((x) => ({ command: x.command, input: x.input, amount: x.amount, label: x.label })), currency: priced[0]!.currency, label: "Basket", email: person?.email, lang: ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en", at: Math.floor(Date.now() / 1000), ...(code ? { code, off } : {}) });
            const sig = yield* Effect.promise(() => sign(ha.secret, raw));
            const r = yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-pay"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(async (x) => ({ status: x.status, j: (await x.json().catch(() => ({}))) as any }), () => ({ status: 502, j: { ok: false, error: "payments_unavailable" } as any })));
            return json(r.status === 200 ? { url: r.j.url, total } : r.j, r.status);
          }
          if (!(yield* within(`pay:app:${Math.floor(Date.now() / 3600000)}`, 120, 3600))) return json({ ok: false, error: "too_many" }, 429);
          const id = crypto.randomUUID().replace(/-/g, ""), lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
          yield* kvPut(`pay:${id}`, { lines: priced, amount: total, currency: priced[0]!.currency, email: person?.email ?? "", lang, status: "pending", at: Date.now(), ...(code ? { code, off } : {}) }, 400 * 86400);
          const s = yield* Effect.promise(() => stripe(sec, "POST", "/v1/checkout/sessions", {
            mode: "payment", payment_method_types: ["card"],
            line_items: priced.map((x) => ({ quantity: 1, price_data: { currency: x.currency, unit_amount: x.amount, product_data: { name: `${x.label || x.command}`.slice(0, 120) }, ...(shop.tax ? { tax_behavior: "exclusive" } : {}) } })),
            ...(shop.tax ? { automatic_tax: { enabled: true } } : {}),
            ...(shop.shipping?.length ? { shipping_address_collection: { allowed_countries: shop.shipping.slice(0, 50) } } : {}),
            customer_email: person?.email || undefined,
            metadata: { choony: "app-pay", pay: id }, payment_intent_data: { metadata: { choony: "app-pay", pay: id } },
            success_url: `${origin}/?paid=${id}`, cancel_url: `${origin}/?basket=1`,
          }, `checkout-${id}`).then((x) => ({ ok: true as const, url: String(x.url) }), (e) => ({ ok: false as const, error: String(e?.message ?? e) })));
          if (!s.ok) console.error("checkout failed", s.error);
          return s.ok ? json({ url: s.url, total }) : json({ ok: false, error: "payments_unavailable" }, 502);
        }
        if (url.pathname === "/api/stripe/webhook" && request.method === "POST" && OWN && store) {
          // Stripe says a checkout was paid. Checked with the webhook's signing secret; each event
          // is handled once; the paid action runs here, and if the app's rules refuse it the
          // payment is refunded at once.
          const raw = yield* Effect.orElseSucceed(request.text, () => "");
          const ev: any = yield* Effect.promise(() => stripeEventFrom(sec, raw, String(request.headers["stripe-signature"] ?? "")));
          if (!ev) return json({ error: "bad_signature" }, 400);
          const o = ev.data?.object ?? {};
          // Memberships: a renewal runs the price's "renews" action, the end runs "ends" (each once per event).
          if (ev.type === "invoice.paid" || ev.type === "customer.subscription.deleted") {
            const subId = ev.type === "invoice.paid" ? String(o.subscription ?? o.parent?.subscription_details?.subscription ?? "") : String(o.id ?? "");
            if (ev.type === "invoice.paid" && o.billing_reason !== "subscription_cycle") return json({ ok: true, ignored: "first_payment" });
            const id: any = subId ? yield* kvGet(`sub:${subId}`) : null, row: any = id ? yield* kvGet(`pay:${id}`) : null;
            if (!row) return json({ ok: true, ignored: "not_ours" });
            if (yield* kvGet(`evt:${ev.id}`)) return json({ ok: true, repeat: true });
            const out = yield* memberPhase(row, ev.type === "invoice.paid" ? "renew" : "end");
            yield* kvPut(`evt:${ev.id}`, 1, 30 * 86400);
            return json({ ok: true, ...out });
          }
          if (ev.type !== "checkout.session.completed" || o.metadata?.choony !== "app-pay") return json({ ok: true, ignored: true });
          if (yield* kvGet(`evt:${ev.id}`)) return json({ ok: true, repeat: true });
          const id = String(o.metadata?.pay ?? ""), row: any = /^[a-f0-9]{32}$/.test(id) ? yield* kvGet(`pay:${id}`) : null;
          if (!row) return json({ ok: true, ignored: "no_payment" });
          if (o.payment_status !== "paid") return json({ ok: true, ignored: "not_paid" });
          if (row.status !== "pending") return json({ ok: true, already: row.status });
          yield* kvPut(`pay:${id}`, { ...row, status: "running", intent: o.payment_intent });
          const ship = o.shipping_details?.address ?? o.collected_information?.shipping_details?.address;
          const shipTo = ship ? [o.shipping_details?.name ?? o.collected_information?.shipping_details?.name, ship.line1, ship.line2, ship.city, ship.state, ship.postal_code, ship.country].filter(Boolean).join(", ") : "";
          if (Array.isArray(row.lines)) {
            // A basket: each line runs in order. A line the rules refuse (sold out, already taken)
            // is refunded on its own; the rest stand. One order email to the owner, one receipt to the buyer.
            const email = row.email || o.customer_details?.email || "";
            const done: any[] = [], refused: any[] = [];
            for (const [li, line] of row.lines.entries()) {
              const r = yield* runPaid({ command: line.command, input: line.input, email, lang: row.lang, quiet: true, pay: id, line: li, amount: line.amount, ...(li === 0 && row.code ? { code: row.code, off: row.off } : {}) });
              // Anything unexpected on one line is refunded too: earlier lines already ran, so the basket is never run twice.
              (r.ok ? done : refused).push({ ...line, why: r.refused ?? r.error });
            }
            const back = refused.reduce((n, x) => n + x.amount, 0);
            let refundOk = true;
            if (back > 0) refundOk = yield* Effect.promise(() => stripe(sec, "POST", "/v1/refunds", { payment_intent: o.payment_intent, amount: back, metadata: { choony: "app-pay", pay: id, reason: "lines refused" } }, `refund-${id}`).then(() => true, () => false));
            const c = (n: number) => `${(n / 100).toFixed(2)} ${String(row.currency).toUpperCase()}`;
            const list = (xs: any[]) => xs.map((x) => `${x.label} (${c(x.amount)})`).join("; ");
            const fields: Record<string, unknown> = { order: id.slice(0, 8), items: list(done) || "none", paid: c(row.amount - (refundOk ? back : 0)), ...(email ? { buyer: email } : {}), ...(shipTo ? { "ship to": shipTo } : {}),
              ...(refused.length ? { refunded: `${list(refused)}${refundOk ? "" : " — automatic refund FAILED, please refund by hand"}` } : {}) };
            yield* Effect.promise(() => notifyMail({ to: "owner", line: done.length ? `New order: ${done.length} item${done.length > 1 ? "s" : ""}` : "An order was refunded in full", fields, lang: row.lang }));
            if (email) yield* Effect.promise(() => notifyMail({ to: "me", email, line: done.length ? "Thanks for your order" : "Your order could not be filled and was refunded", fields, lang: row.lang }));
            yield* kvPut(`pay:${id}`, { ...row, status: !refused.length ? "done" : !done.length ? (refundOk ? "refunded" : "refund_failed") : (refundOk ? "part_refunded" : "refund_failed"), intent: o.payment_intent, done: done.length, refused: refused.map((x) => x.why) });
            yield* indexOrder({ id, at: Date.now(), email, shipTo, currency: row.currency, amount: row.amount, refunded: refundOk ? back : 0, items: [...done.map((x) => ({ label: x.label, amount: x.amount })), ...refused.map((x) => ({ label: x.label, amount: x.amount, refused: x.why }))], status: !refused.length ? "paid" : !done.length ? "refunded" : "part refunded" });
            yield* kvPut(`evt:${ev.id}`, 1, 30 * 86400);
            return json({ ok: true, done: done.length, refunded: refused.length, refundOk });
          }
          if (row.every) {
            // A membership's first payment: the action runs once; renewals and the end come as their own events.
            yield* kvPut(`sub:${o.subscription}`, id, 3650 * 86400);
            if (o.customer && (row.email || o.customer_details?.email)) yield* kvPut(`cust:${String(row.email || o.customer_details?.email).toLowerCase()}`, String(o.customer), 3650 * 86400);
          }
          const out = yield* runPaid({ command: row.command, input: row.input, email: row.email || o.customer_details?.email || "", lang: row.lang, extra: shipTo ? { "ship to": shipTo } : {}, ...(row.every ? {} : { pay: id, amount: row.amount }), ...(row.code ? { code: row.code, off: row.off } : {}) });
          const single = (status: string, refunded: number) => indexOrder({ id, at: Date.now(), email: row.email || o.customer_details?.email || "", shipTo, currency: row.currency, amount: row.amount, refunded, items: [{ label: row.label || row.command, amount: row.amount }], status });
          if (out.ok) { yield* kvPut(`pay:${id}`, { ...row, status: "done", intent: o.payment_intent }); yield* single("paid", 0); yield* kvPut(`evt:${ev.id}`, 1, 30 * 86400); return json({ ok: true }); }
          if (out.refused) {
            const r = yield* Effect.promise(() => stripe(sec, "POST", "/v1/refunds", { payment_intent: o.payment_intent, metadata: { choony: "app-pay", pay: id, reason: out.refused } }, `refund-${id}`).then(() => true, () => false));
            yield* kvPut(`pay:${id}`, { ...row, status: r ? "refunded" : "refund_failed", intent: o.payment_intent, detail: out.refused });
            yield* single(r ? "refunded" : "refund failed", r ? row.amount : 0);
            yield* Effect.promise(() => notifyMail({ to: "owner", line: r ? `A payment was refunded: the app refused "${row.command}" (${out.refused})` : `Please refund a payment by hand: the app refused "${row.command}" and the automatic refund failed`, fields: { amount: `${(row.amount / 100).toFixed(2)} ${String(row.currency).toUpperCase()}`, payment: String(o.payment_intent) }, lang: "en" }));
            yield* kvPut(`evt:${ev.id}`, 1, 30 * 86400);
            return json({ ok: true, refunded: r });
          }
          // Something unexpected: put it back and let Stripe send the message again later.
          yield* kvPut(`pay:${id}`, { ...row, status: "pending" });
          return json({ ok: false, error: "try_again" }, 500);
        }
        // An in-app purchase from the native app: Apple's signed transaction is checked (apple.ts), its
        // product and bundle must be this action's, and each transaction runs the action once.
        // Sandbox purchases are accepted too: App Review and TestFlight buy in Sandbox against the live app.
        const iapM = url.pathname.match(/^\/api\/iap\/([A-Za-z0-9_]+)$/);
        if (iapM && request.method === "POST") {
          const tag = iapM[1]!, product = iap.get(tag);
          if (!product || !store) return json({ ok: false, error: "this action is not sold in the app" }, 404);
          const person = signIn && auth ? yield* who(request) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const { jws, ...fields } = body ?? {};
          const v = yield* Effect.promise(() => verifyAppleTransaction(String(jws ?? "")));
          if (!v.tx) return json({ ok: false, error: "purchase_not_verified" }, 400);
          if (v.tx.productId !== product || !iapBundles.includes(v.tx.bundleId)) return json({ ok: false, error: "purchase_not_for_this" }, 400);
          if (!["Production", "Sandbox"].includes(String(v.tx.environment))) return json({ ok: false, error: "purchase_not_verified" }, 400);
          const q = yield* quote(tag, fields, person);
          if (!q.ok) return json({ ok: false, error: q.error }, q.status);
          const key = `iap:${v.tx.transactionId}`, seen: any = yield* kvGet(key);
          if (seen?.status === "done") return json({ ok: true, already: true });
          if (seen?.status === "running") return json({ ok: false, error: "try_again" }, 409);
          // Kept ten years: an Apple transaction never expires, so neither may the record that it was used.
          const TEN_YEARS = 10 * 365 * 86400;
          yield* kvPut(key, { status: "running", command: tag, at: Date.now() }, 600);
          const out = yield* runPaid({ command: tag, input: q.input, ...(person?.email ? { email: person.email } : {}), lang: ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en" });
          if (out.ok) { yield* kvPut(key, { status: "done", command: tag, product, env: v.tx.environment, who: person?.handle ?? "", at: Date.now() }, TEN_YEARS); return json({ ok: true }); }
          // Refused: the purchase stays undelivered (Apple refunds it on request); the same transaction may try again.
          yield* kvPut(key, { status: "refused", command: tag, refused: out.refused ?? out.error ?? "", at: Date.now() }, TEN_YEARS);
          return out.refused ? json({ ok: false, refused: out.refused }, 400) : json({ ok: false, error: out.error ?? "failed" }, 500);
        }
        if (url.pathname === "/api/paid" && request.method === "POST") {
          const a = (rules as any).auth;
          const raw = yield* Effect.orElseSucceed(request.text, () => "");
          if (!a?.secret || !same(String(request.headers["x-proof-sig"] ?? ""), yield* Effect.promise(() => sign(a.secret, raw)))) return json({ error: "forbidden" }, 403);
          const job: any = JSON.parse(raw);
          if (Math.abs(Date.now() / 1000 - Number(job.at ?? 0)) > 300 || job.project !== a.project) return json({ error: "stale" }, 403);
          if (job.command !== "__gift" && (!byTag.get(job.command) || !prices.has(job.command))) return json({ error: "no such command" }, 404);
          if (job.phase === "renew" || job.phase === "end") return json({ ok: true, ...(yield* memberPhase(job, job.phase)) });
          const out = yield* runPaid(job);
          return out.ok ? json({ ok: true }) : out.refused ? json({ ok: false, refused: out.refused }, 400) : json({ ok: false, error: out.error }, 500);
        }
        const m = url.pathname.match(/^\/api\/cmd\/([A-Za-z0-9_]+)$/);
        if (m && request.method === "POST") {
          if (prices.has(m[1])) return json({ ok: false, error: "pay first" }, 402);
          const cmd = byTag.get(m[1]);
          if (!cmd) return json({ error: "no such command" }, 404);
          // With sign-in on, every command needs a signed-in person, and "me" fields are theirs:
          // whatever the page sent for them is replaced, so nobody can act in someone else's name.
          const person = signIn && auth ? yield* who(request) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          if (ownerCmds.has(m[1]) && !isOwner(person)) return json({ ok: false, error: "owner_only" }, 403);
          if (yield* staffNeedsTwoStep(m[1], person)) return json({ ok: false, error: "two_step_required" }, 403);
          return yield* Effect.gen(function* () {
            const body: any = normalized(yield* request.json, normFields.get(m[1]));
            const rg = roleGate(m[1], body, roleCmds, myRoles, yield* heldBy(person?.email), isOwner(person), ROLES);
            if (!rg.ok) return json({ ok: false, error: rg.error }, 403);
            // Server-filled fields: the person ("me"), their role, and the time ("now"). Whatever the page sent for them is replaced.
            const mine = { ...(person ? Object.fromEntries((meFields.get(m[1]) ?? []).map((f) => [f, person.handle])) : {}), ...rg.fill, ...More.nowFill(nowFields.get(m[1])) };
            const seatErr = yield* seatCheck(m[1], { ...body, ...mine });
            if (seatErr) return json({ ok: false, error: seatErr }, 409);
            const lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
            const client: any = yield* AppApi.clientInProcess;
            // A repeating form: the same action for each week (or day), each with its own id. Each one stands or is refused alone.
            const rp = repeats.get(m[1]);
            if (rp && body?._repeat != null && Number(body._repeat) !== 1) {
              const { _repeat, ...rest } = body;
              const series = More.expandRepeat(rp, { ...rest, ...mine }, _repeat);
              if (!series) return json({ ok: false, error: "invalid" }, 400);
              let made = 0; const refused: string[] = [];
              for (const one of series) {
                const r = yield* Effect.gen(function* () {
                  const input = yield* Schema.decodeUnknownEffect(cmd)({ ...one, _tag: m[1] });
                  const { _tag, ...fields } = input as any;
                  yield* client[m[1]](fields);
                  yield* after(m[1], fields, person?.email ?? "", lang);
                  return "ok";
                }).pipe(Effect.catch((e: any) => Effect.succeed(String(e?._tag ?? "failed"))));
                if (r === "ok") made++; else refused.push(r);
              }
              return json(made > 0 ? { ok: true, made, skipped: refused } : { ok: false, refused: refused[0] ?? "failed" });
            }
            const input = yield* Schema.decodeUnknownEffect(cmd)({ ...body, ...mine, _tag: m[1] });
            const { _tag, ...fields } = input as any;
            const receipt: any = yield* client[m[1]](fields);
            const how = mail.get(m[1]);
            if (how && (rules as any).auth) {
              if (how.me && person) yield* Effect.promise(() => notifyMail({ to: "me", email: person.email, line: how.line, fields, lang }));
              if (how.owner) yield* Effect.promise(() => notifyMail({ to: "owner", line: how.line, fields: person ? { ...fields, by: person.handle } : fields, lang }));
            }
            yield* after(m[1], fields, person?.email ?? "", lang);
            return json({ ok: true, reply: receipt?.reply ?? null, commits: receipt?.commits ?? null });
          }).pipe(
            Effect.provide(services),
            Effect.catch((e: any) =>
              Effect.succeed(
                e && typeof e._tag === "string" && manifest.commands.some((c) => c.rejects.includes(e._tag))
                  ? json({ ok: false, refused: e._tag, fields: { ...e } })
                  : json({ ok: false, error: e?._tag === "SchemaError" || /Expected|ParseError|Schema/.test(String(e?.message ?? "")) ? "invalid" : "failed" }, 400),
              ),
            ),
            Effect.scoped,
          ) as Effect.Effect<HttpServerResponse.HttpServerResponse>;
        }
        // Nothing else under /api is served: every command goes through /api/cmd above, where
        // sign-in, "me" fields and prices are enforced. (The model's own RPC endpoint is not exposed.)
        if (url.pathname.startsWith("/api")) return json({ error: "no such route" }, 404);
        return HttpServerResponse.text("Not found", { status: 404 });
      // The command schemas are typed loosely (any), which used to leave this handler's requirements as any; said plainly here.
      }) as Effect.Effect<HttpServerResponse.HttpServerResponse, never, any>,
    };
  }).pipe(Effect.provide(Layer.mergeAll(AppLive, Cloudflare.KV.ReadWriteNamespaceBinding, Cloudflare.R2.ReadWriteBucketBinding, Cloudflare.Email.SendBinding, Cloudflare.Workers.CronEventSourceLive))),
) {}
