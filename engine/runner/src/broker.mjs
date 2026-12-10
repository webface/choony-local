// The only place the Cloudflare token lives. A deploy sandbox gets a one-time key for one stage;
// the broker adds the real token only to calls that read account basics or touch that stage's
// own Proofbox resources. Everything else is refused, so even code that escapes the gates
// cannot reach any other Worker in the account.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

const CF = "https://api.cloudflare.com";

export function startBroker({ token = process.env.CLOUDFLARE_API_TOKEN, account = process.env.CLOUDFLARE_ACCOUNT_ID, host = "127.0.0.1", port = 0, log = () => {}, capture = false } = {}) {
  if (!token || !account) throw new Error("broker needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID");
  const grants = new Map(); // key -> { stage, expires }
  const seen = [];
  // KV namespaces are addressed by id, not name: an id is this stage's only when its title is.
  const kvTitle = new Map(); // id -> title
  async function titleOf(id) {
    if (kvTitle.has(id)) return kvTitle.get(id);
    const r = await fetch(`${CF}/client/v4/accounts/${account}/storage/kv/namespaces/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    const t = j?.result?.title ?? null; if (t) kvTitle.set(id, t); return t;
  }

  async function allowed(method, path, stage, body) {
    const a = `/client/v4/accounts/${account}`;
    const read = method === "GET" || method === "HEAD";
    // A resource belongs to this stage only when its name is exactly "proofbox-<kind>-<stage>"
    // with an optional "-<hash>". A name that merely contains the stage does not.
    const ours = (seg) => !!seg && /^[a-z][a-z0-9]{2,19}$/.test(stage) && new RegExp(`^proofbox-[a-z0-9]+-${stage}(?:-[a-z0-9]+)*$`).test(seg.toLowerCase());
    if (read && (path === "/client/v4/user/tokens/verify" || path === "/client/v4/accounts" || path === "/client/v4/memberships" || path === a)) return true;
    if (read && (path === `${a}/workers/domains` || path.startsWith(`${a}/workers/domains?`) || path === `${a}/workers/subdomain` || path === `${a}/workers/durable_objects/namespaces` || path.startsWith(`${a}/workers/durable_objects/namespaces?`))) return true;
    let m;
    if ((m = path.match(new RegExp(`^${a}/workers/scripts/([^/?]+)(/[^?]*)?(\\?.*)?$`)))) return ours(decodeURIComponent(m[1]));
    if ((m = path.match(new RegExp(`^${a}/workers/workers/([^/?]+)(/[^?]*)?(\\?.*)?$`)))) return ours(decodeURIComponent(m[1]));
    if ((m = path.match(new RegExp(`^${a}/workflows/([^/?]+)(/[^?]*)?(\\?.*)?$`)))) return ours(decodeURIComponent(m[1]));
    if (read && (path === `${a}/workflows` || path.startsWith(`${a}/workflows?`) || path === `${a}/workers/scripts` || path.startsWith(`${a}/workers/scripts?`))) return true;
    const bodyName = (k) => { try { return JSON.parse(String(body ?? "{}"))[k]; } catch { return undefined; } };
    // R2 (an app's uploads): its own bucket by name; listing is a read.
    if (read && (path === `${a}/r2/buckets` || path.startsWith(`${a}/r2/buckets?`))) return true;
    if (method === "POST" && (path === `${a}/r2/buckets` || path.startsWith(`${a}/r2/buckets?`))) return ours(bodyName("name"));
    if ((m = path.match(new RegExp(`^${a}/r2/buckets/([^/?]+)(/[^?]*)?(\\?.*)?$`)))) return ours(decodeURIComponent(m[1]));
    // KV (an app's team and its own-keys store): create with its own title; then by id.
    if (read && (path === `${a}/storage/kv/namespaces` || path.startsWith(`${a}/storage/kv/namespaces?`))) return true;
    if (method === "POST" && path === `${a}/storage/kv/namespaces`) return ours(bodyName("title"));
    if ((m = path.match(new RegExp(`^${a}/storage/kv/namespaces/([a-f0-9]{32})(/[^?]*)?(\\?.*)?$`)))) {
      if (method === "PUT" && !m[2] && !ours(bodyName("title"))) return false; // a rename keeps it ours
      return ours(await titleOf(m[1]));
    }
    return false;
  }

  const server = createServer(async (req, res) => {
    const g = grants.get(req.headers["x-proofbox-broker"]);
    const path = req.url;
    if (!g || g.expires < Date.now()) { res.writeHead(403).end(JSON.stringify({ success: false, errors: [{ message: "no grant" }] })); return; }
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const ok = capture || (await allowed(req.method, path.split("#")[0], g.stage, body && body.length < 65536 ? body.toString("utf8") : undefined));
    seen.push(`${ok ? "ALLOW" : "DENY "} ${req.method} ${path.replace(account, "{acct}")}`);
    log(seen[seen.length - 1]);
    if (!ok) { res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ success: false, errors: [{ code: 10000, message: `Proofbox broker refused ${req.method} ${path.split("?")[0].replace(account, "{acct}")}` }] })); return; }
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!["host", "x-proofbox-broker", "authorization", "connection", "content-length"].includes(k)) headers[k] = v;
    headers.authorization = `Bearer ${token}`;
    try {
      const r = await fetch(CF + path, { method: req.method, headers, body });
      const out = Buffer.from(await r.arrayBuffer());
      // Learn the titles of namespaces this stage creates or lists, so later calls by id are checked fast.
      if (/\/storage\/kv\/namespaces(\?|$)/.test(path)) try { const j = JSON.parse(out.toString("utf8")); for (const n of [].concat(j.result ?? [])) if (n?.id && n?.title) kvTitle.set(n.id, n.title); } catch {}
      const rh = {}; r.headers.forEach((v, k) => { if (!["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k)) rh[k] = v; });
      res.writeHead(r.status, rh).end(out);
    } catch (e) { res.writeHead(502).end(String(e)); }
  });

  return new Promise((resolve) => server.listen(port, host, () => resolve({
    port: server.address().port,
    grant(stage, ttlMs = 15 * 60_000) { const key = randomBytes(24).toString("hex"); grants.set(key, { stage: stage.toLowerCase(), expires: Date.now() + ttlMs }); return key; },
    revoke(key) { grants.delete(key); },
    seen, close: () => server.close(),
  })));
}
