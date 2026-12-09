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
const as = async (who) => { if (!who) return null; if (people[who]) return people[who];
  const email = who.includes("@") ? who : `${who}@local.test`, name = who.split("@")[0].replace(/^./, (c) => c.toUpperCase());
  const r = await fetch(B + "/auth/start", { method: "POST", body: JSON.stringify({ email, name }) }); return (people[who] = r.headers.get("set-cookie").split(";")[0]); };
const call = async (who, cmd, body) => { const ck = await as(who); const r = await fetch(B + "/api/cmd/" + cmd, { method: "POST", headers: ck ? { cookie: ck } : {}, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({})); return { status: r.status, ok: j.ok === true, refused: j.refused ?? null, error: j.error ?? null }; };
const verdict = (r, e) => e === "ok" ? r.ok : typeof e === "number" ? r.status === e : typeof e === "string" && e.startsWith("refused") ? (!r.ok && !!r.refused && (e === "refused" || r.refused === e.slice(8))) : false;
const out = { id, app: p.ui?.brand?.name ?? p.brief, at: new Date().toISOString(), steps: [], races: [] };
for (const s of spec.steps ?? []) { const r = await call(s.as, s.cmd, s.body); const pass = verdict(r, s.expect);
  out.steps.push({ label: s.label, expect: s.expect, got: r.ok ? "ok" : r.refused ? "refused:" + r.refused : r.status + " " + (r.error ?? ""), pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${s.label.padEnd(60)} ${r.ok ? "ok" : r.refused ?? r.status + " " + r.error}`); }
for (const race of spec.races ?? []) {
  for (const s of race.setup ?? []) await call(s.as, s.cmd, s.body);
  const who = [...Array(race.n ?? 10)].map((_, i) => `racer${i}-${Math.random().toString(36).slice(2, 6)}`);
  await Promise.all(who.map(as));
  for (const s of race.each ?? []) await Promise.all(who.map((w) => call(w, s.cmd, s.body)));
  const rs = await Promise.all(who.map((w) => call(w, race.cmd, JSON.parse(JSON.stringify(race.body).replaceAll("{who}", w)))));
  const wins = rs.filter((r) => r.ok).length, pass = wins === race.winners;
  out.races.push({ label: race.label, n: who.length, winners: wins, expected: race.winners, refused: [...new Set(rs.filter((r) => !r.ok).map((r) => r.refused ?? r.status))], pass });
  console.log(`${pass ? "PASS" : "FAIL"}  RACE ${race.label.padEnd(55)} ${wins}/${who.length} won (expected ${race.winners})`); }
fs.mkdirSync(path.join(DATA, "attacks"), { recursive: true });
fs.writeFileSync(path.join(DATA, "attacks", id + ".json"), JSON.stringify(out, null, 1));
const all = [...out.steps, ...out.races]; console.log(`\n${all.filter((x) => x.pass).length}/${all.length} passed`);
