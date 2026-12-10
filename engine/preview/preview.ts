// Local preview of a built app (laptop R&D, branch local-qwen). Same model, same page, same /api routes
// as server/Worker.ts, but storage is Alchemy's in-memory store and sign-in is simulated (no email).
import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ManagedRuntime from "effect/ManagedRuntime";
import http from "node:http";
import { createHash } from "node:crypto";
import { App } from "../src/App.model.ts";
import { AppApi } from "./Api.ts";
import { page, rules } from "./assets.ts";
import { shapeOf } from "./shape.ts";
import { meFieldsOf, ownerCmdsOf, viewAccessOf, viewFor } from "./auth.ts";
const viewAccess = viewAccessOf((rules as any).ui);

const OWNER = (process.env.PREVIEW_OWNER ?? "rui@bikecoop.test").toLowerCase();
const PORT = Number(process.env.PORT ?? 8899);
const rt = ManagedRuntime.make(App.layer(Layer.empty).pipe(Layer.provide(Domain.InMemory)));
const R: any = rules;
const commands: any[] = (App as any).commands ?? [];
const byTag = new Map(commands.map((c: any) => [c.tag ?? c.identifier, c]));
const shape = shapeOf(App);
const viewNames = new Set(shape.views.map((v: any) => v.name));
const meFields = meFieldsOf(R.ui), ownerCmds = ownerCmdsOf(R.ui);
// Brand images (from fal at build time) arrive as data URIs in rules.assets, served like the Worker does.
const assetFiles = new Map<string, { type: string; bytes: Buffer }>();
for (const [name, uri] of Object.entries<string>(R.assets ?? {})) { const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(uri ?? ""); if (m && /^[a-z]+$/.test(name)) assetFiles.set(name, { type: m[1], bytes: Buffer.from(m[2], "base64") }); }
const manifest = {
  shape, ui: R.ui ?? null, assets: Object.fromEntries([...assetFiles.keys()].map((k) => [k, `/assets/${k}`])), title: R.title ?? "App", signIn: R.ui?.signIn === true, ownerOnly: [...ownerCmds], prices: {},
  brief: R.brief ?? "", rules: R.rules ?? [], proof: R.proof ?? [],
  commands: commands.map((c: any) => ({ tag: c.tag ?? c.identifier, schema: Schema.toJsonSchemaDocument(c), rejects: (c.rejects ?? []).map((r: any) => r.identifier ?? r.name), events: (c.events ?? []).map((e: any) => e.identifier ?? e.name) })),
};
const handleOf = (email: string, name: string) => { const h = createHash("sha256").update(email).digest(); return `${name} (${String(((h[0] << 8) | h[1]) % 10000).padStart(4, "0")})`; };
const personOf = (req: http.IncomingMessage) => { const m = /(?:^|;\s*)pv=([^;]+)/.exec(req.headers.cookie ?? ""); if (!m) return null;
  try { const s = JSON.parse(Buffer.from(m[1], "base64url").toString()); return { email: s.e, name: s.n, handle: handleOf(s.e, s.n) }; } catch { return null; } };
const banner = `<div onclick="this.remove()" title="Tap to hide" style="position:fixed;top:calc(env(safe-area-inset-top) + 64px);right:8px;z-index:9999;max-width:min(320px,calc(100vw - 16px));background:#111;color:#fff;font:11.5px/1.35 system-ui;padding:6px 11px;border-radius:12px;opacity:.88;cursor:pointer">Local preview · built by Qwen4 offline · sign-in simulated (owner: ${OWNER}) · tap to hide</div>
<script>{const f=window.fetch;window.fetch=async(u,o)=>{const r=await f(u,o);if(String(u).includes("/auth/start")&&r.ok)setTimeout(()=>location.reload(),250);return r}}</script>`;
const html = page.replace("</body>", banner + "</body>");
const send = (res: http.ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(code, { "content-type": typeof body === "string" ? "text/html; charset=utf-8" : "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body)); };
const bodyOf = async (req: http.IncomingMessage) => { let b = ""; for await (const c of req) b += c; try { return JSON.parse(b || "{}"); } catch { return {}; } };

http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost"), p = url.pathname;
  try {
    if ((p === "/" || p === "/rules") && req.method === "GET") return send(res, 200, html);
    if (p === "/manifest.json") return send(res, 200, manifest);
    const a = p.match(/^\/assets\/([a-z]+)$/);
    if (a && assetFiles.has(a[1])) { const f = assetFiles.get(a[1])!; res.writeHead(200, { "content-type": f.type, "cache-control": "public, max-age=86400" }); return res.end(f.bytes); }
    if (p === "/auth/me") { const me = personOf(req); return send(res, 200, me ? { signedIn: true, name: me.name, handle: me.handle, owner: me.email === OWNER } : { signedIn: false }); }
    if (p === "/auth/start" && req.method === "POST") { const b = await bodyOf(req); const e = String(b.email ?? "").trim().toLowerCase(), n = String(b.name ?? "").trim().slice(0, 40);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return send(res, 400, { ok: false, error: "bad_email" }); if (!n) return send(res, 400, { ok: false, error: "bad_name" });
      return send(res, 200, { ok: true }, { "set-cookie": `pv=${Buffer.from(JSON.stringify({ e, n })).toString("base64url")}; Path=/; HttpOnly; SameSite=Lax` }); }
    if (p === "/auth/out") return send(res, 200, { ok: true }, { "set-cookie": "pv=; Path=/; Max-Age=0" });
    const v = p.match(/^\/api\/view\/([A-Za-z0-9_]+)\/([^/]+)$/);
    if (v) { if (!viewNames.has(v[1])) return send(res, 404, { error: "no such view" });
      const state = await rt.runPromise(Effect.gen(function* () { const c: any = yield* AppApi.clientInProcess; return yield* c[v[1]].get(decodeURIComponent(v[2])); }).pipe(Effect.scoped) as any);
      const me = personOf(req), r = viewFor(viewAccess.get(v[1]), state, me, !!me && me.email === OWNER);
      return r.status === 200 ? send(res, 200, { ok: true, state: r.state }) : send(res, r.status, { ok: false, error: r.status === 401 ? "sign_in" : "owner_only" }); }
    const m = p.match(/^\/api\/cmd\/([A-Za-z0-9_]+)$/);
    if (m && req.method === "POST") { const cmd = byTag.get(m[1]); if (!cmd) return send(res, 404, { error: "no such command" });
      const person = personOf(req);
      if (manifest.signIn && !person) return send(res, 401, { ok: false, error: "sign_in" });
      if (ownerCmds.has(m[1]) && person?.email !== OWNER) return send(res, 403, { ok: false, error: "owner_only" });
      const body = await bodyOf(req);
      const mine = person ? Object.fromEntries((meFields.get(m[1]) ?? []).map((f: string) => [f, person.handle])) : {};
      const out = await rt.runPromise(Effect.gen(function* () {
        const input: any = yield* Schema.decodeUnknownEffect(cmd)({ ...body, ...mine, _tag: m[1] });
        const c: any = yield* AppApi.clientInProcess; const { _tag, ...fields } = input;
        const receipt: any = yield* c[m[1]](fields);
        return { code: 200, body: { ok: true, reply: receipt?.reply ?? null } };
      }).pipe(Effect.scoped, Effect.catch((e: any) => Effect.succeed(e && typeof e._tag === "string" && manifest.commands.some((c) => c.rejects.includes(e._tag))
        ? { code: 200, body: { ok: false, refused: e._tag, fields: { ...e } } } : { code: 400, body: { ok: false, error: /Schema|Expected/.test(String(e?._tag ?? e?.message)) ? "invalid" : "failed" } }))) as any);
      console.log(new Date().toISOString().slice(11, 19), m[1], person?.handle ?? "-", out.body.ok ? "ok" : out.body.refused ?? out.body.error);
      return send(res, out.code, out.body); }
    if (p.startsWith("/api")) return send(res, 404, { error: "no such route" });
    send(res, 404, "Not found");
  } catch (e: any) { console.error(e); send(res, 500, { ok: false, error: "failed" }); }
}).listen(PORT, "0.0.0.0", () => console.log(`preview on :${PORT}`));
