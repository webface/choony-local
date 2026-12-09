// End-to-end from the terminal: grill (recommended answers), then build.
// OPENROUTER_API_KEY must be set. Usage: node src/cli.mjs "<brief>"
import { grillStep } from "./grill.mjs";
import { build } from "./build.mjs";
import { makeJob } from "./workspace.mjs";
import { writeFileSync } from "node:fs";

const brief = process.argv[2] ?? "A sign-up sheet for a community yoga studio's classes, where a class can never be overbooked.";
const decisions = [];
let last = null, cost = 0;
const t0 = Date.now();
for (let i = 0; i < 8; i++) {
  const s = await grillStep({ brief, decisions, lastAnswer: last });
  cost += s.cost;
  if (s.rule && last) {
    Object.assign(last, { story: s.rule.story, always: s.rule.always, refusal: s.rule.refusal });
    console.log(`   rule: ${s.rule.story}${s.rule.always ? `\n   always: ${s.rule.always}` : ""}`);
  }
  if (s.done || !s.next) break;
  const o = s.next.options[0];
  const d = { id: `d${decisions.length + 1}`, branch: s.next.branch, question: s.next.question, answer: `${o.label}: ${o.detail ?? ""}` };
  console.log(`\n${d.id} [${d.branch}] ${s.next.question}\n   why: ${s.next.why}\n   options: ${s.next.options.map((x, j) => (j ? "" : "*") + x.label).join(" | ")}`);
  decisions.push(d);
  last = d;
}
console.log(`\ngrill: ${decisions.length} decisions, US$${cost.toFixed(4)}, ${((Date.now() - t0) / 1000).toFixed(0)}s`);

const { dir } = makeJob();
const t1 = Date.now();
const res = await build({
  dir, brief, decisions,
  emit: (e) => {
    if (e.type === "tool") process.stdout.write(`  ${e.name}${e.path ? " " + e.path : ""}\n`);
    if (e.type === "gate") process.stdout.write(`    ${e.ok ? "PASS" : "FAIL"} ${e.name} ${e.summary} (${(e.ms / 1000).toFixed(1)}s)\n`);
    if (e.type === "image") process.stdout.write(`    image ${e.name}: ${e.state}${e.kb ? ` (${e.kb} KB)` : ""}${e.error ? ` ${e.error}` : ""}\n`);
  },
});
console.log(`\nbuild: ${res.status}, ${res.turns} turns, US$${res.cost.toFixed(4)}, ${((Date.now() - t1) / 1000).toFixed(0)}s, dir ${dir}`);
if (res.status === "question") console.log(`QUESTION from proof: ${res.rule}\n${res.story}`);
if (res.report) for (const r of res.report.rules) console.log(`  ${r.standing.padEnd(8)} ${r.name}`);
writeFileSync(process.env.OUT ?? "last-build.json", JSON.stringify({ brief, decisions, ...res }));
console.log("saved", process.env.OUT ?? "last-build.json", "| screens:", res.ui?.screens?.map((s) => s.title).join(", "), "| images:", Object.keys(res.assets ?? {}).join(", "));
