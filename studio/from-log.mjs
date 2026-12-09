// Rebuild a project from a terminal interview log (when the build crashed after the interview).
// node studio/from-log.mjs <run.log> "<brief>"   -> prints the new project id (status "ready")
import fs from "node:fs"; import path from "node:path"; import { randomUUID } from "node:crypto";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DATA = process.env.CHOONY_DATA ?? path.join(ROOT, "data");
const [log, brief] = process.argv.slice(2);
const decisions = []; let d = null;
for (const line of fs.readFileSync(log, "utf8").split("\n")) {
  let m;
  if ((m = line.match(/^(d\d+) \[(.+?)\] (.+)$/))) { d = { id: m[1], branch: m[2], question: m[3], kind: "rule" }; decisions.push(d); }
  else if (d && (m = line.match(/^\s+options: \*([^|]+)/))) d.answer = m[1].trim();
  else if (d && (m = line.match(/^\s+rule: (.+)$/))) d.story = m[1].trim();
  else if (d && (m = line.match(/^\s+always: (.+)$/))) d.always = m[1].trim();
}
const done = decisions.filter((x) => x.answer && (x.story || x.always));
const id = randomUUID().replace(/-/g, "").slice(0, 8);
fs.writeFileSync(path.join(DATA, "projects", id + ".json"), JSON.stringify({ id, brief, created: Date.now(), decisions: done, status: "ready", events: [], stats: { questions: done.length } }, null, 1));
console.log(id, `${done.length} decisions`);
