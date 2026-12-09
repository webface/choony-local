// Import a terminal build (runner/src/cli.mjs output) into the studio: node studio/import.mjs <run.json> [run.log]
import fs from "node:fs"; import path from "node:path"; import { randomUUID } from "node:crypto";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DATA = process.env.CHOONY_DATA ?? path.join(ROOT, "data");
const [json, log] = process.argv.slice(2);
const b = JSON.parse(fs.readFileSync(json, "utf8")), L = log && fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
const g = L.match(/^grill: (\d+) decisions.*?(\d+)s$/m), m = L.match(/^build: (\w+), (\d+) turns.*?(\d+)s, dir (\S+)/m);
const decisions = b.decisions.map((d) => ({ ...d, kind: d.kind ?? "rule" }));
const id = randomUUID().replace(/-/g, "").slice(0, 8);
const p = { id, brief: b.brief, created: Date.now(), updated: Date.now(), decisions, status: b.status === "green" ? "green" : "stopped",
  dir: m?.[4] ?? null, files: b.files, report: b.report, ui: b.ui, imported: path.basename(json),
  stats: { grillMs: g ? +g[2] * 1000 : 0, questions: decisions.length, builds: 1, turns: b.turns, buildMs: m ? +m[3] * 1000 : 0, cost: 0 },
  events: [{ type: "build-end", status: b.status, turns: b.turns, ms: m ? +m[3] * 1000 : 0, t: Date.now() }] };
fs.mkdirSync(path.join(DATA, "projects"), { recursive: true });
fs.writeFileSync(path.join(DATA, "projects", id + ".json"), JSON.stringify(p, null, 1));
console.log(id);
