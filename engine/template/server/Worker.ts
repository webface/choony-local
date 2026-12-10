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
import { makeAuth, meFieldsOf, mailOf, sendMail, pricesOf, unitsOf, sign, same, ownerCmdsOf, viewAccessOf, viewFor, rolesOf, roleCmdsOf, myRoleFieldsOf, roleGate } from "./auth.ts";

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
// Sign-in: on when the screen spec asks for it and Proof gave the app its secret at ship.
const auth = makeAuth((rules as any).auth);
const signIn = !!auth && (rules as any).ui?.signIn === true;
const meFields = meFieldsOf((rules as any).ui);
const mail = mailOf((rules as any).ui);
const prices = pricesOf((rules as any).ui);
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
const manifest = {
  shape,
  ui: (rules as any).ui ?? null,
  assets: Object.fromEntries([...assetFiles].map(([k, f]) => [k, `/assets/${k}?v=${f.bytes.length.toString(36)}${(f.bytes[f.bytes.length >> 1] ?? 0).toString(36)}${(f.bytes[f.bytes.length >> 2] ?? 0).toString(36)}`])),
  title: (rules as any).title ?? "App",
  signIn,
  ownerOnly: [...ownerCmds],
  prices: Object.fromEntries([...prices].map(([k, v]) => [k, v.from ? { column: v.from.column, currency: v.currency, per: v.per } : { amount: v.amount, currency: v.currency, per: v.per }])),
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
    const teamOf = (): Effect.Effect<Record<string, string[]>> =>
      teamKv ? teamKv.get("team", "text").pipe(Effect.map((t) => { try { return t ? JSON.parse(t) : {}; } catch { return {}; } }), Effect.orElseSucceed(() => ({}))) as any : Effect.succeed({});
    const heldBy = (email?: string) => Effect.map(teamOf(), (t) => (email ? (t[email.toLowerCase()] ?? []).filter((r) => ROLES.includes(r)) : []));
    // The model's services exist here at init; request handlers are given them.
    const services = yield* Effect.context<never>();
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const url = new URL(request.url, "http://localhost");
        if ((url.pathname === "/" || url.pathname === "/rules") && request.method === "GET")
          return HttpServerResponse.text(page, { headers: { "content-type": "text/html; charset=utf-8" } });
        if (url.pathname === "/manifest.json") return json(manifest);
        const fm = url.pathname.match(/^\/fonts\/([a-z0-9-]+\.woff2)$/);
        if (fm && Object.hasOwn(fonts, fm[1]!)) return HttpServerResponse.uint8Array(Uint8Array.from(atob(fonts[fm[1]!]!), (c) => c.charCodeAt(0)), { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" } });
        // Uploads go to Choony's file store under this app's own key; the page then sends the
        // returned address as the field's value.
        if (url.pathname === "/api/upload" && request.method === "POST") {
          if (!files?.key) return json({ error: "uploads are off" }, 404);
          if (signIn && auth && !(yield* Effect.promise(() => auth.person(request.cookies)))) return json({ ok: false, error: "sign_in" }, 401);
          const type = String(request.headers["content-type"] ?? "");
          const body = yield* Effect.orElseSucceed(request.arrayBuffer, () => new ArrayBuffer(0));
          if (!body.byteLength || body.byteLength > 10 * 1024 * 1024) return json({ error: "files up to 10 MB" }, 413);
          const r = yield* Effect.promise(() => fetch(`${files.base}/files/upload`, { method: "POST", headers: { "content-type": type, "x-proof-files": `${files.project}.${files.key}` }, body }).then(async (x) => ({ status: x.status, j: await x.json().catch(() => ({})) })));
          return json(r.j, r.status);
        }
        if (url.pathname.startsWith("/auth/")) {
          if (!signIn || !auth) return json({ error: "sign-in is off" }, 404);
          if (url.pathname === "/auth/me") {
            const p = yield* Effect.promise(() => auth.person(request.cookies));
            return json(p ? { signedIn: true, name: p.name, handle: p.handle, owner: isOwner(p), roles: yield* heldBy(p.email) } : { signedIn: false });
          }
          if (url.pathname === "/auth/start" && request.method === "POST") {
            const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
            const lang = ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en";
            const r = yield* Effect.promise(() => auth.start(body, lang));
            return json(r, r.ok ? 200 : r.error === "too_many" ? 429 : 400);
          }
          if (url.pathname === "/auth/link" && request.method === "GET") {
            const cookie = yield* Effect.promise(() => auth.link(url.searchParams));
            return HttpServerResponse.text("", { status: 302, headers: { location: cookie ? "/" : "/?signin=expired", ...(cookie ? { "set-cookie": cookie } : {}) } });
          }
          if (url.pathname === "/auth/out" && request.method === "POST")
            return HttpServerResponse.jsonUnsafe({ ok: true }, { headers: { "set-cookie": auth.signOut() } });
          return json({ error: "no such route" }, 404);
        }
        // The team: only the owner reads or changes who holds which role; nobody can give themselves one.
        if (url.pathname === "/api/team" && teamKv) {
          const me = signIn && auth ? yield* Effect.promise(() => auth.person(request.cookies)) : null;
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
            const person = signIn && auth ? yield* Effect.promise(() => auth.person(request.cookies)) : null;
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
          const price = prices.get(pay[1]), cmd = byTag.get(pay[1]), a = (rules as any).auth;
          if (!price || !cmd || !a?.secret) return json({ error: "this action has no price" }, 404);
          const person = signIn && auth ? yield* Effect.promise(() => auth.person(request.cookies)) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          if (ownerCmds.has(pay[1]) && !isOwner(person)) return json({ ok: false, error: "owner_only" }, 403);
          const body: any = yield* Effect.orElseSucceed(request.json, () => ({}));
          const rg = roleGate(pay[1], body, roleCmds, myRoles, yield* heldBy(person?.email), isOwner(person), ROLES);
          if (!rg.ok) return json({ ok: false, error: rg.error }, 403);
          const mine = { ...(person ? Object.fromEntries((meFields.get(pay[1]) ?? []).map((f) => [f, person.handle])) : {}), ...rg.fill };
          const ok = yield* Schema.decodeUnknownEffect(cmd)({ ...body, ...mine, _tag: pay[1] }).pipe(Effect.map(() => true), Effect.orElseSucceed(() => false));
          if (!ok) return json({ ok: false, error: "please check this" }, 400);
          const { _tag, lang: _l, ...input } = { ...body, ...mine } as any;
          // A per-item price is read here, from the row the request points at: never from the page.
          let amount = price.amount, label = price.label;
          if (price.from) {
            const from = price.from;
            const read = Effect.gen(function* () { const client: any = yield* AppApi.clientInProcess; return yield* client[from.view].get(shape.views.find((v: any) => v.name === from.view)?.constKey ?? "all"); }).pipe(Effect.provide(services), Effect.catch(() => Effect.succeed(null)), Effect.scoped) as Effect.Effect<any>;
            const find = (state: any) => (state?.[from.list] ?? []).find((r: any) => Object.entries(from.fill).every(([field, col]) => String(r?.[col]) === String(input[field])));
            // The list is brought up to date a moment after each change: give a just-added item a few tries.
            let row: any = find(yield* read);
            for (let i = 0; i < 4 && !row; i++) { yield* Effect.sleep("450 millis"); row = find(yield* read); }
            amount = Math.round(Number(row?.[from.column] ?? 0));
            if (!row || !(amount >= 100 && amount <= 500000)) return json({ ok: false, error: "this has no price" }, 400);
          }
          // Per day or per item: multiply by units read from the request's own fields (the same ones the command records).
          if (price.per) {
            const n = unitsOf(price.per, input);
            if (!n) return json({ ok: false, error: "please check this" }, 400);
            amount = amount * n; label = `${label} × ${n}${price.per.days ? (n === 1 ? " day" : " days") : ""}`;
            if (amount > 2_000_000) return json({ ok: false, error: "please check this" }, 400);
          }
          const raw = JSON.stringify({ project: a.project, command: pay[1], input, amount, currency: price.currency, label, email: person?.email, lang: ["en", "fr", "es"].includes(body?.lang) ? body.lang : "en", at: Math.floor(Date.now() / 1000) });
          const sig = yield* Effect.promise(() => sign(a.secret, raw));
          const r = yield* Effect.promise(() => fetch(a.relay.replace(/\/app-mail$/, "/app-pay"), { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig }, body: raw }).then(async (x) => ({ status: x.status, j: await x.json().catch(() => ({})) as any })));
          return json(r.j, r.status);
        }
        if (url.pathname === "/api/paid" && request.method === "POST") {
          const a = (rules as any).auth;
          const raw = yield* Effect.orElseSucceed(request.text, () => "");
          if (!a?.secret || !same(String(request.headers["x-proof-sig"] ?? ""), yield* Effect.promise(() => sign(a.secret, raw)))) return json({ error: "forbidden" }, 403);
          const job: any = JSON.parse(raw);
          if (Math.abs(Date.now() / 1000 - Number(job.at ?? 0)) > 300 || job.project !== a.project) return json({ error: "stale" }, 403);
          const cmd = byTag.get(job.command);
          if (!cmd || !prices.has(job.command)) return json({ error: "no such command" }, 404);
          return yield* Effect.gen(function* () {
            const input = yield* Schema.decodeUnknownEffect(cmd)({ ...job.input, _tag: job.command });
            const client: any = yield* AppApi.clientInProcess;
            const { _tag, ...fields } = input as any;
            const receipt: any = yield* client[job.command](fields);
            // A paid action that recorded nothing did nothing for the money (for example a second
            // booking by someone already booked, which the model quietly accepts): say so, and the
            // payment is refunded.
            if (Array.isArray(receipt?.events) && receipt.events.length === 0) return json({ ok: false, refused: "NothingChanged" }, 400);
            // The same emails a free action sends: a confirmation to the person who paid, a note to the owner.
            const how = mail.get(job.command);
            if (how) {
              const lang = ["en", "fr", "es"].includes(job.lang) ? job.lang : "en";
              if (how.me && typeof job.email === "string" && job.email) yield* Effect.promise(() => sendMail(a, { to: "me", email: job.email, line: how.line, fields, lang }));
              if (how.owner) yield* Effect.promise(() => sendMail(a, { to: "owner", line: how.line, fields, lang }));
            }
            return json({ ok: true });
          }).pipe(
            Effect.provide(services),
            Effect.catch((e: any) => Effect.succeed(e && typeof e._tag === "string" && manifest.commands.some((c) => c.rejects.includes(e._tag)) ? json({ ok: false, refused: e._tag }, 400) : json({ ok: false, error: String(e?.message ?? e) }, 500))),
            Effect.scoped,
          ) as Effect.Effect<HttpServerResponse.HttpServerResponse>;
        }
        const m = url.pathname.match(/^\/api\/cmd\/([A-Za-z0-9_]+)$/);
        if (m && request.method === "POST") {
          if (prices.has(m[1])) return json({ ok: false, error: "pay first" }, 402);
          const cmd = byTag.get(m[1]);
          if (!cmd) return json({ error: "no such command" }, 404);
          // With sign-in on, every command needs a signed-in person, and "me" fields are theirs:
          // whatever the page sent for them is replaced, so nobody can act in someone else's name.
          const person = signIn && auth ? yield* Effect.promise(() => auth.person(request.cookies)) : null;
          if (signIn && !person) return json({ ok: false, error: "sign_in" }, 401);
          if (ownerCmds.has(m[1]) && !isOwner(person)) return json({ ok: false, error: "owner_only" }, 403);
          return yield* Effect.gen(function* () {
            const body: any = yield* request.json;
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
              if (how.me && person) yield* Effect.promise(() => sendMail((rules as any).auth, { to: "me", email: person.email, line: how.line, fields, lang }));
              if (how.owner) yield* Effect.promise(() => sendMail((rules as any).auth, { to: "owner", line: how.line, fields: person ? { ...fields, by: person.handle } : fields, lang }));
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
      }),
    };
  }).pipe(Effect.provide(Layer.mergeAll(AppLive, Cloudflare.KV.ReadWriteNamespaceBinding))),
) {}
