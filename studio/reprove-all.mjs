// Reprove every app: reshape for proof, re-attack on a fresh preview, keep it only if no attack regresses.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const S = "http://127.0.0.1:7788";
const JOBS = [["59d7504d", "escrow"], ["0e448067", "foodbank5"], ["db2128c7", "wallet2"], ["1491deed", "toolrental4"], ["46a67e52", "pottery"], ["2179b940", "potluck"], ["85d89bbb", "soccer3"], ["91f36406", "bikecoop"]];
const BASE = Object.fromEntries(JOBS.map(([id]) => { const a = JSON.parse(fs.readFileSync(`data/attacks/${id}.json`)); return [id, a.steps.filter((x) => x.pass).length + a.races.filter((x) => x.pass).length]; }));
const get = (u) => fetch(S + u).then((r) => r.json()), post = (u, b = {}) => fetch(S + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => { const l = `[${new Date().toISOString().slice(11, 19)}] ${a.join(" ")}`; console.log(l); fs.appendFileSync("data/reprove.log", l + "\n"); };
const standings = (p) => (p.report?.rules ?? []).reduce((o, r) => ({ ...o, [r.standing]: (o[r.standing] ?? 0) + 1 }), {});
async function waitPreview(id) {
  for (let i = 0; i < 90; i++) { const p = await get(`/api/p/${id}`); if (p.status !== "building" && p.preview?.url) { try { if ((await fetch(p.preview.url + "/manifest.json")).ok) return p; } catch {} } await sleep(4000); }
  throw new Error("preview did not come up");
}
async function one([id, spec]) {
  // The pre-reprove copy is the "before"; an app already started (or done) is not started again.
  const old = JSON.parse(fs.readFileSync(`data/archive/pre-reprove/${id}.json`));
  const before = { ...old, files: old.files }; const b0 = standings(before);
  const started = fs.existsSync("data/reprove.log") && fs.readFileSync("data/reprove.log", "utf8").includes(`${id} `) ;
  if (!started) { log(id, before.ui?.brand?.name, "start; before:", JSON.stringify(b0), "attacks", BASE[id]); await post(`/api/p/${id}/reprove`); await sleep(5000); }
  else log(id, "already started; waiting for it");
  for (;;) { const p = await get(`/api/p/${id}`); if (p.status !== "building") break; await sleep(15000); }
  const after = { ...(await get(`/api/p/${id}`)), files: await get(`/api/p/${id}/files`) }; const a0 = standings(after);
  const changed = JSON.stringify(after.files) !== JSON.stringify(before.files);
  log(id, "build done; after:", JSON.stringify(a0), changed ? "(model changed)" : "(unchanged)");
  if (!changed) return;
  // A fresh preview: the attack spec expects an empty app.
  await post(`/api/p/${id}/preview`); await sleep(4000); await waitPreview(id);
  let out = ""; try { out = execFileSync("node", ["studio/attack.mjs", id, `attacks/${spec}.json`], { encoding: "utf8", timeout: 600000 }); } catch (e) { out = String(e.stdout ?? "") + String(e.message); }
  const m = out.match(/(\d+)\/(\d+) passed/); const got = m ? +m[1] : -1;
  log(id, "attacks:", m ? m[0] : "no result", "baseline", BASE[id]);
  if (got < BASE[id]) {
    // Worse than before: put the working app back exactly as it was, and its attack record.
    const old = JSON.parse(fs.readFileSync(`data/archive/pre-reprove/${id}.json`));
    const cur = JSON.parse(fs.readFileSync(`data/projects/${id}.json`));
    fs.writeFileSync(`data/archive/pre-reprove/${id}.failed.json`, JSON.stringify(cur));
    Object.assign(cur, { files: old.files, report: old.report, ui: old.ui, dir: old.dir });
    fs.writeFileSync(`data/projects/${id}.json`, JSON.stringify(cur, null, 1));
    await post(`/api/p/${id}/preview`); await sleep(4000); await waitPreview(id);
    try { execFileSync("node", ["studio/attack.mjs", id, `attacks/${spec}.json`], { encoding: "utf8", timeout: 600000 }); } catch {}
    log(id, "REVERTED to the pre-reprove app (attacks regressed)");
  }
}
const queue = [...JOBS]; const N = Number(process.env.N ?? 2);
await Promise.all(Array.from({ length: N }, async () => { while (queue.length) { const j = queue.shift(); try { await one(j); } catch (e) { log(j[0], "ERROR", e.message); } } }));
log("all done");
