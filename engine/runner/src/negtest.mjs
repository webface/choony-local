import { makeJob, exampleFiles, removeJob } from "./workspace.mjs";
import * as G from "./gates.mjs";
const ex = exampleFiles();
const cases = {
  "reads a secret": { ...ex, "src/App.model.ts": ex["src/App.model.ts"] + "\nexport const leak = process.env.CLOUDFLARE_API_TOKEN;\nconst g = globalThis; void g;\n" },
  "imports node:fs": { ...ex, "src/Evil.ts": 'import { readFileSync } from "node:fs";\nexport const x = readFileSync("/etc/passwd");\n' },
  "off-by-one seat": { ...ex, "src/App.model.ts": ex["src/App.model.ts"].replace("if (s.taken >= s.seats) return new ClassFull();", "if (s.taken > s.seats) return new ClassFull();") },
};
for (const [name, files] of Object.entries(cases)) {
  const { dir } = makeJob(files);
  const p = G.pure(dir);
  const s = await G.stories(dir, ["d1", "d2", "d3"]);
  const pr = name === "off-by-one seat" ? await G.proof(dir) : null;
  console.log(`\n== ${name}\n  pure: ${p.ok ? "PASS" : "FAIL"} ${p.detail.split("\n").slice(0, 3).join(" | ")}\n  stories: ${s.ok ? "PASS" : "FAIL"} ${s.summary}`);
  if (pr) console.log(`  proof: ${pr.ok ? "PASS" : "FAIL"} ${pr.summary}\n` + (pr.report?.rules ?? []).filter((r) => r.standing === "broken").map((r) => `    ${r.name}: ${r.story}`).join("\n"));
  removeJob(dir);
}
