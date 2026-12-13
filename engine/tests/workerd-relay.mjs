// A stand-in for Choony's hosted backend: checkout says "paid" at once (calls the app's /api/paid),
// refunds and emails are recorded. Only for testing the real Worker on workerd.
import http from "node:http"; import { createHmac, randomBytes } from "node:crypto"; import fs from "node:fs";
const SECRET = fs.readFileSync(process.env.APP_SECRET_FILE ?? ".secret", "utf8").trim(), APP = "http://localhost:1337";
const sig = (raw) => createHmac("sha256", SECRET).update(raw).digest("hex");
const log = { pays: [], refunds: [], mail: [], portal: [] };
const body = async (req) => { let b = ""; for await (const c of req) b += c; return b; };
http.createServer(async (req, res) => {
  const raw = await body(req), ok = req.headers["x-proof-sig"] === sig(raw), j = (() => { try { return JSON.parse(raw); } catch { return {}; } })();
  const send = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (req.url === "/log") return send(200, log);
  if (!ok) return send(403, { error: "bad_signature" });
  if (req.url === "/app-pay") {
    const id = randomBytes(8).toString("hex").slice(0, 15); log.pays.push({ id, ...j });
    // Paid: run each line (or the action) in the app as Choony's backend does after Stripe's message.
    setTimeout(async () => {
      const jobs = Array.isArray(j.lines) ? j.lines.map((l, i) => ({ pay: `${id}-${i}`, amount: l.amount, command: l.command, input: l.input, ...(i === 0 && j.code ? { code: j.code } : {}) })) : [{ ...(j.every ? {} : { pay: id, amount: j.amount }), command: j.command, input: j.input, ...(j.code ? { code: j.code } : {}) }];
      for (const x of jobs) { const r = JSON.stringify({ project: j.project, email: j.email, lang: j.lang, at: Math.floor(Date.now() / 1000), ...x }); const a = await fetch(APP + "/api/paid", { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": sig(r) }, body: r }); log.pays.at(-1).ran = [...(log.pays.at(-1).ran ?? []), await a.json()]; }
    }, 50);
    return send(200, { url: "https://checkout.test/" + id });
  }
  // Wallet passes: Choony's backend signs them; here the request is recorded and a stand-in zip comes back.
  if (req.url === "/app-push") { (log.apns ||= []).push(j); return send(200, { ok: true, sent: j.to.length - 1 + (j.android?.length ?? 0), gone: j.to.slice(1).map((d) => d.t) }); }
  if (req.url === "/app-sms") { (log.sms ||= []).push(j); return send(200, { ok: true, used: log.sms.length, allowance: 300 }); }
  if (req.url === "/app-pass") { (log.passes ||= []).push(j); return send(200, { ok: true, pkpass: Buffer.from("PK\u0003\u0004 stand-in pass").toString("base64") }); }
  if (req.url === "/app-refund") { log.refunds.push(j); return send(200, { ok: true, refunded: 1 }); }
  if (req.url === "/app-notify" || req.url === "/app-mail") { log.mail.push(j); return send(200, { ok: true }); }
  if (req.url === "/app-portal") { log.portal.push(j); return send(200, { ok: true, url: "https://billing.test/portal" }); }
  send(404, { error: "no" });
}).listen(8940, () => console.log("relay on 8940"));
