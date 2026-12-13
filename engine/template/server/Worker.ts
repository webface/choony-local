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
  prices: Object.fromEntries([...prices].map(([k, v]) => [k, { ...(v.from && !v.from.lookup ? { column: v.from.column } : { amount: v.amount }), currency: v.currency, per: v.per, ...(v.cart && (OWN || !!(rules as any).auth?.secret) ? { cart: true } : {}) }])),
  iap: Object.fromEntries(iap),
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
  `<link rel="manifest" href="/app.webmanifest"><meta name="theme-color" content="${brandAccent}"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="${htmlEsc(shortName)}">${homeIconUrl ? `<link rel="apple-touch-icon" href="${homeIconUrl}"><link rel="icon" href="${homeIconUrl}">` : ""}</head>`);
const byTag = new Map(commands.map((c: any) => [c.tag ?? c.identifier, c]));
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
    const store = OWN || iap.size ? yield* Cloudflare.KV.ReadWriteNamespace(Cloudflare.KV.Namespace("Store")) : null;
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
    const kvPut = (k: string, v: unknown, ttl = 90 * 86400): Effect.Effect<void> => store ? Effect.asVoid(Effect.orElseSucceed(store.put(k, JSON.stringify(v), { expirationTtl: ttl }) as any, () => undefined)) as any : Effect.void;
    // The app's emails: through the hosted relay, or (own keys) straight from Resend.
    const notifyMail = (m: { to: "me" | "owner"; email?: string; line: string; fields: Record<string, unknown>; lang: string }) => {
      if (!OWN) return sendMail((rules as any).auth, m);
      const to = m.to === "owner" ? ownerEmail : String(m.email ?? "");
      return to ? sendNotice(sec, { to, line: m.line, fields: m.fields, base: origin, title: appTitle, lang: m.lang }).then(() => undefined) : Promise.resolve();
    };
    const teamOf = (): Effect.Effect<Record<string, string[]>> =>
      teamKv ? teamKv.get("team", "text").pipe(Effect.map((t) => { try { return t ? JSON.parse(t) : {}; } catch { return {}; } }), Effect.orElseSucceed(() => ({}))) as any : Effect.succeed({});
    const heldBy = (email?: string) => Effect.map(teamOf(), (t) => (email ? (t[email.toLowerCase()] ?? []).filter((r) => ROLES.includes(r)) : []));
    // The model's services exist here at init; request handlers are given them.
    const services = yield* Effect.context<never>();
    // Runs a paid action after the payment went through (hosted relay or Stripe webhook).
    const runPaid = (job: { command: string; input: any; email?: string; lang?: string; extra?: Record<string, string>; quiet?: boolean }): Effect.Effect<{ ok: boolean; refused?: string; error?: string }> => {
      const cmd = byTag.get(job.command);
      if (!cmd || !prices.has(job.command)) return Effect.succeed({ ok: false, refused: "NoSuchCommand" });
      return Effect.gen(function* () {
        const input = yield* Schema.decodeUnknownEffect(cmd)({ ...job.input, _tag: job.command });
        const client: any = yield* AppApi.clientInProcess;
        const { _tag, ...fields } = input as any;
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
      const mine = { ...(person ? Object.fromEntries((meFields.get(tag) ?? []).map((f) => [f, person.handle])) : {}), ...rg.fill };
      const ok = yield* Schema.decodeUnknownEffect(cmd)({ ...body, ...mine, _tag: tag }).pipe(Effect.map(() => true), Effect.orElseSucceed(() => false));
      if (!ok) return { ok: false as const, status: 400, error: "please check this" };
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
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const url = new URL(request.url, "http://localhost");
        // The app's own address, for links in emails and Stripe's return pages. Pinned by the studio
        // after deploy (APP_BASE); before that, from the Host header (request.url is only a path here).
        if (OWN) { const host = String(request.headers["host"] ?? ""); origin = sec("APP_BASE") || (host ? `${/^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https"}://${host}` : url.origin); }
        if ((url.pathname === "/" || url.pathname === "/rules") && request.method === "GET")
          return HttpServerResponse.text(pageHtml, { headers: { "content-type": "text/html; charset=utf-8" } });
        if (url.pathname === "/app.webmanifest" && request.method === "GET")
          return HttpServerResponse.text(webManifest, { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" } });
        if (url.pathname === "/manifest.json") return json(manifest);
        const fm = url.pathname.match(/^\/fonts\/([a-z0-9-]+\.woff2)$/);
        if (fm && Object.hasOwn(fonts, fm[1]!)) return HttpServerResponse.uint8Array(Uint8Array.from(atob(fonts[fm[1]!]!), (c) => c.charCodeAt(0)), { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" } });
        // Uploads go to Choony's file store under this app's own key; the page then sends the
        // returned address as the field's value.
        if (url.pathname === "/api/upload" && request.method === "POST" && bucket) {
          if (signIn && auth && !(yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))))) return json({ ok: false, error: "sign_in" }, 401);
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
          if (signIn && auth && !(yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))))) return json({ ok: false, error: "sign_in" }, 401);
          const type = String(request.headers["content-type"] ?? "");
          const body = yield* Effect.orElseSucceed(request.arrayBuffer, () => new ArrayBuffer(0));
          if (!body.byteLength || body.byteLength > 10 * 1024 * 1024) return json({ error: "files up to 10 MB" }, 413);
          const r = yield* Effect.promise(() => fetch(`${files.base}/files/upload`, { method: "POST", headers: { "content-type": type, "x-proof-files": `${files.project}.${files.key}` }, body }).then(async (x) => ({ status: x.status, j: await x.json().catch(() => ({})) })));
          return json(r.j, r.status);
        }
        if (url.pathname.startsWith("/auth/")) {
          if (!signIn || !auth) return json({ error: "sign-in is off" }, 404);
          if (url.pathname === "/auth/me") {
            const p = yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"])));
            return json(p ? { signedIn: true, name: p.name, handle: p.handle, owner: isOwner(p), roles: yield* heldBy(p.email) } : { signedIn: false });
          }
          if (url.pathname === "/auth/start" && request.method === "POST") {
            const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
            if (OWN) {
              // The same limits the hosted relay keeps: 4 links per address per 10 minutes, 200 per hour for the app.
              const e = String(body?.email ?? "").trim().toLowerCase().slice(0, 200), now = Math.floor(Date.now() / 1000);
              if (!(yield* within(`mail:${e}:${Math.floor(now / 600)}`, 4, 600)) || !(yield* within(`mail:app:${Math.floor(now / 3600)}`, 200, 3600))) return json({ ok: false, error: "too_many" }, 429);
            }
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
          const me = signIn && auth ? yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : null;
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
        const v = url.pathname.match(/^\/api\/view\/([A-Za-z0-9_]+)\/([^/]+)$/);
        if (v && request.method === "GET") {
          if (!viewNames.has(v[1])) return json({ error: "no such view" }, 404);
          return yield* Effect.gen(function* () {
            const client: any = yield* AppApi.clientInProcess;
            const state = yield* client[v[1]].get(decodeURIComponent(v[2]));
            // Lists marked owner, private or mine are not readable by everyone (and "mine" returns only your rows).
            const person = signIn && auth ? yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : null;
            const r = viewFor(viewAccess.get(v[1]), state, person, isOwner(person), yield* heldBy(person?.email));
            return r.status === 200 ? json({ ok: true, state: r.state }) : json({ ok: false, error: r.status === 401 ? "sign_in" : "owner_only" }, r.status);
          }).pipe(
            Effect.provide(services),
            Effect.catch((e: any) => Effect.succeed(json({ ok: false, error: String(e?._tag ?? e?.message ?? e) }, 400))),
            Effect.scoped,
          ) as Effect.Effect<HttpServerResponse.HttpServerResponse>;
        }
        const pay = url.pathname.match(/^\/api\/pay\/([A-Za-z0-9_]+)$/);
        if (pay && request.method === "POST") {
          const a = (rules as any).auth;
          if (!prices.get(pay[1]) || !byTag.get(pay[1]) || !(OWN ? store : a?.secret)) return json({ error: "this action has no price" }, 404);
          const person = signIn && auth ? yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const q = yield* quote(pay[1], body, person);
          if (!q.ok) return json({ ok: false, error: q.error }, q.status);
          const { input, amount, label } = q, price = q.price;
          if (OWN) {
            // Own keys: a Stripe Checkout on the owner's account. What is being bought is kept here
            // (KV) under a random id; Stripe only carries the id back in its "paid" message.
            if (!(yield* within(`pay:app:${Math.floor(Date.now() / 3600000)}`, 120, 3600))) return json({ ok: false, error: "too_many" }, 429);
            const id = crypto.randomUUID().replace(/-/g, ""), lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
            yield* kvPut(`pay:${id}`, { command: pay[1], input, amount, currency: price.currency, label, email: person?.email ?? "", lang, status: "pending", at: Date.now() });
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
          const raw = JSON.stringify({ project: a.project, command: pay[1], input, amount, currency: price.currency, label, email: person?.email, lang: ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en", at: Math.floor(Date.now() / 1000) });
          const sig = yield* Effect.promise(() => sign(a.secret, raw));
          const r = yield* Effect.promise(() => fetch(a.relay.replace(/\/app-mail$/, "/app-pay"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(async (x) => ({ status: x.status, j: await x.json().catch(() => ({})) as any })));
          return json(r.j, r.status);
        }
        if (url.pathname.startsWith("/api/owner/")) {
          // The owner's back office: orders and refunds (own keys), checked against the owner's email.
          const person = auth ? yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : null;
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
          return json({ ok: false, error: "not found" }, 404);
        }
        if (url.pathname === "/api/checkout" && request.method === "POST") {
          // A basket: several priced items in one Stripe Checkout (own keys only). Every line is
          // checked and priced on the server exactly like a single payment; the page only says
          // which items and how many.
          const ha = (rules as any).auth;
          if (OWN ? !store : !(ha?.secret && ha?.relay)) return json({ ok: false, error: "payments_unavailable" }, 404);
          const person = signIn && auth ? yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : null;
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
          const total = priced.reduce((n, x) => n + x.amount, 0);
          if (total > 5_000_000) return json({ ok: false, error: "please check this" }, 400);
          if (!OWN) {
            // Hosted on choony.app: the backend opens one Checkout for every line and, once it is paid,
            // runs each line here through /api/paid; a refused line is refunded by itself.
            const raw = JSON.stringify({ project: ha.project, lines: priced.map((x) => ({ command: x.command, input: x.input, amount: x.amount, label: x.label })), currency: priced[0]!.currency, label: "Basket", email: person?.email, lang: ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en", at: Math.floor(Date.now() / 1000) });
            const sig = yield* Effect.promise(() => sign(ha.secret, raw));
            const r = yield* Effect.promise(() => fetch(ha.relay.replace(/\/app-mail$/, "/app-pay"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(async (x) => ({ status: x.status, j: (await x.json().catch(() => ({}))) as any }), () => ({ status: 502, j: { ok: false, error: "payments_unavailable" } as any })));
            return json(r.status === 200 ? { url: r.j.url, total } : r.j, r.status);
          }
          if (!(yield* within(`pay:app:${Math.floor(Date.now() / 3600000)}`, 120, 3600))) return json({ ok: false, error: "too_many" }, 429);
          const id = crypto.randomUUID().replace(/-/g, ""), lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
          yield* kvPut(`pay:${id}`, { lines: priced, amount: total, currency: priced[0]!.currency, email: person?.email ?? "", lang, status: "pending", at: Date.now() });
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
            for (const line of row.lines) {
              const r = yield* runPaid({ command: line.command, input: line.input, email, lang: row.lang, quiet: true });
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
          const out = yield* runPaid({ command: row.command, input: row.input, email: row.email || o.customer_details?.email || "", lang: row.lang, extra: shipTo ? { "ship to": shipTo } : {} });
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
          const person = signIn && auth ? yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : null;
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
          if (!byTag.get(job.command) || !prices.has(job.command)) return json({ error: "no such command" }, 404);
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
          const person = signIn && auth ? yield* Effect.promise(() => auth.person(sessionCookies(request.cookies, request.headers["authorization"]))) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          if (ownerCmds.has(m[1]) && !isOwner(person)) return json({ ok: false, error: "owner_only" }, 403);
          return yield* Effect.gen(function* () {
            const body: any = normalized(yield* request.json, normFields.get(m[1]));
            const rg = roleGate(m[1], body, roleCmds, myRoles, yield* heldBy(person?.email), isOwner(person), ROLES);
          if (!rg.ok) return json({ ok: false, error: rg.error }, 403);
          const mine = { ...(person ? Object.fromEntries((meFields.get(m[1]) ?? []).map((f) => [f, person.handle])) : {}), ...rg.fill };
            const input = yield* Schema.decodeUnknownEffect(cmd)({ ...body, ...mine, _tag: m[1] });
            const client: any = yield* AppApi.clientInProcess;
            const { _tag, ...fields } = input as any;
            const receipt: any = yield* client[m[1]](fields);
            const how = mail.get(m[1]);
            if (how && (rules as any).auth) {
              const lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
              if (how.me && person) yield* Effect.promise(() => notifyMail({ to: "me", email: person.email, line: how.line, fields, lang }));
              if (how.owner) yield* Effect.promise(() => notifyMail({ to: "owner", line: how.line, fields: person ? { ...fields, by: person.handle } : fields, lang }));
            }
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
  }).pipe(Effect.provide(Layer.mergeAll(AppLive, Cloudflare.KV.ReadWriteNamespaceBinding, Cloudflare.R2.ReadWriteBucketBinding, Cloudflare.Email.SendBinding))),
) {}
