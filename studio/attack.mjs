// Attack a running app preview with a spec, record the results for the report.
// node studio/attack.mjs <project-id> attacks/<name>.json
// spec: { "owner": "owner@local.test", "steps": [ { "label", "as": "ada"|null, "cmd", "body", "expect": "ok"|"refused"|"refused:Name"|401|403 } ],
//         "races": [ { "label", "n": 10, "cmd", "body", "setup": [steps...], "winners": 1 } ] }
import fs from "node:fs"; import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DATA = process.env.CHOONY_DATA ?? path.join(ROOT, "data");
const [id, specFile] = process.argv.slice(2);
const p = JSON.parse(fs.readFileSync(path.join(DATA, "projects", id + ".json"), "utf8"));
const B = p.preview?.url; if (!B) throw new Error("no preview running for " + id);
const spec = JSON.parse(fs.readFileSync(specFile, "utf8"));
const people = {};
// "owner@local.test" in a spec means the app's owner: the preview's owner is the one in Settings.
const OWNER = (await import(path.join(ROOT, "studio/settings.mjs"))).load().owner.email || "owner@local.test";
const as = async (who) => { if (!who) return null; if (people[who]) return people[who];
  const email = who === "owner@local.test" ? OWNER : who.includes("@") ? who : `${who.toLowerCase().replace(/[^a-z0-9]+/g, ".")}@local.test`, name = who.split("@")[0].replace(/^./, (c) => c.toUpperCase());
  const r = await fetch(B + "/auth/start", { method: "POST", body: JSON.stringify({ email, name }) }); return (people[who] = r.headers.get("set-cookie").split(";")[0]); };
const handles = {};
const handle = async (who) => handles[who] ?? (handles[who] = (await (await fetch(B + "/auth/me", { headers: { cookie: await as(who) } })).json()).handle);
// "{handle:ada}" in a body becomes Ada's signed-in handle (what the server writes into "me" fields).
const fill = async (v) => { let s = JSON.stringify(v ?? {}); for (const m of [...s.matchAll(/\{handle:([\w@.-]+)\}/g)]) s = s.replaceAll(m[0], await handle(m[1])); return JSON.parse(s); };
// A read step: { "view": "Accounts", "list": "items", "as": "ada", "expect": 200|401|403, "rows": n, "sum": { "column": "balance", "equals": n } }
const read = async (s) => { const ck = await as(s.as); const r = await fetch(`${B}/api/view/${s.view}/${s.key ?? "all"}`, { headers: ck ? { cookie: ck } : {} }); const j = await r.json().catch(() => ({}));
  const rows = j.state?.[s.list ?? "items"] ?? []; let pass = r.status === (s.expect ?? 200), got = String(r.status);
  if (pass && s.rows !== undefined) { pass = rows.length === s.rows; got += ` ${rows.length} rows`; }
  if (pass && s.sum) { const t = rows.reduce((n, x) => n + Number(x[s.sum.column] ?? 0), 0); pass = t === s.sum.equals; got += ` sum ${s.sum.column}=${t}`; }
  return { pass, got }; };
const call = async (who, cmd, body) => { const r = await call1(who, cmd, body, "cmd"); return r.status === 402 ? call1(who, cmd, body, "pay") : r; };
// A priced command answers 402 on /api/cmd: it goes through /api/pay like the page (the preview charges in test mode).
const call1 = async (who, cmd, body, route) => { body = await fill(body); const ck = await as(who); const r = await fetch(B + "/api/" + route + "/" + cmd, { method: "POST", headers: ck ? { cookie: ck } : {}, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({})); return { status: r.status, ok: j.ok === true, refused: j.refused ?? null, error: j.error ?? null, paid: j.paid?.amount ?? null }; };
const verdict = (r, e) => e === "ok" ? r.ok : typeof e === "number" ? r.status === e : typeof e === "string" && e.startsWith("refused") ? (!r.ok && !!r.refused && (e === "refused" || r.refused === e.slice(8))) : false;
const out = { id, app: p.ui?.brand?.name ?? p.brief, at: new Date().toISOString(), steps: [], races: [] };
// A team step: { "team": { "as": "ben", "roles": ["Manager"] }, "by": "owner@local.test"|"ana", "expect": 200|403 } assigns roles through the app's own /api/team.
const team = async (s) => { const who = s.team.as, email = who.includes("@") ? who : `${who.toLowerCase().replace(/[^a-z0-9]+/g, ".")}@local.test`; await as(who);
  const r = await fetch(B + "/api/team", { method: "POST", headers: { cookie: await as(s.by ?? spec.owner ?? "owner@local.test") }, body: JSON.stringify({ email, roles: s.team.roles }) });
  const want = s.expect ?? 200; return { pass: r.status === want, got: String(r.status) }; };
for (const s of spec.steps ?? []) {
  if (s.team) { const v = await team(s); out.steps.push({ label: s.label, expect: s.expect ?? 200, got: v.got, pass: v.pass }); console.log(`${v.pass ? "PASS" : "FAIL"}  ${s.label.padEnd(60)} ${v.got}`); continue; }
  if (s.view) { const v = await read(s); out.steps.push({ label: s.label, expect: s.expect ?? 200, got: v.got, pass: v.pass }); console.log(`${v.pass ? "PASS" : "FAIL"}  ${s.label.padEnd(60)} ${v.got}`); continue; }
  // A charges step: { "charges": true, "total": n } reads the preview's test-payment ledger as the owner.
  if (s.charges) { const r = await fetch(B + "/api/charges", { headers: { cookie: await as(s.as ?? spec.owner ?? "owner@local.test") } }); const j = await r.json().catch(() => ({}));
    const pass = s.expect !== undefined ? r.status === s.expect : r.status === 200 && j.total === s.total; out.steps.push({ label: s.label, expect: s.total, got: `${r.status} total ${j.total}`, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${s.label.padEnd(60)} ${r.status} total ${j.total}`); continue; }
  const r = await call(s.as, s.cmd, s.body); const pass = verdict(r, s.expect) && (s.paid === undefined || r.paid === s.paid);
  out.steps.push({ label: s.label, expect: s.expect, got: (r.ok ? "ok" : r.refused ? "refused:" + r.refused : r.status + " " + (r.error ?? "")) + (s.paid !== undefined ? ` paid ${r.paid ?? "nothing"} (want ${s.paid})` : ""), pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${s.label.padEnd(60)} ${r.ok ? "ok" + (r.paid != null ? ` paid ${r.paid}` : "") : r.refused ?? r.status + " " + r.error}`); }
for (const race of spec.races ?? []) {
  for (const s of race.setup ?? []) await call(s.as, s.cmd, s.body);
  // "as": one person firing every request at once (double spending); otherwise n different people.
  const who = race.as ? [...Array(race.n ?? 10)].map(() => race.as) : [...Array(race.n ?? 10)].map((_, i) => `racer${i}-${Math.random().toString(36).slice(2, 6)}`);
  await Promise.all(who.map(as));
  for (const s of race.each ?? []) await Promise.all(who.map((w) => call(w, s.cmd, s.body)));
  const rs = await Promise.all(who.map((w) => call(w, race.cmd, JSON.parse(JSON.stringify(race.body).replaceAll("{who}", w)))));
  const wins = rs.filter((r) => r.ok).length, pass = wins === race.winners;
  out.races.push({ label: race.label, n: who.length, winners: wins, expected: race.winners, refused: [...new Set(rs.filter((r) => !r.ok).map((r) => r.refused ?? r.status))], pass });
  console.log(`${pass ? "PASS" : "FAIL"}  RACE ${race.label.padEnd(55)} ${wins}/${who.length} won (expected ${race.winners})`); }
fs.mkdirSync(path.join(DATA, "attacks"), { recursive: true });
fs.writeFileSync(path.join(DATA, "attacks", id + ".json"), JSON.stringify(out, null, 1));
const all = [...out.steps, ...out.races]; console.log(`\n${all.filter((x) => x.pass).length}/${all.length} passed`);
