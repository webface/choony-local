// Runs every gate on the template's own example model.
import { makeJob, exampleFiles, removeJob } from "./workspace.mjs";
import * as G from "./gates.mjs";
const { dir } = makeJob(exampleFiles());
console.log("job", dir);
for (const g of [() => G.pure(dir), () => G.types(dir), () => G.stories(dir, ["d1", "d2"]), () => G.proof(dir)]) {
  const r = await g();
  console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name.padEnd(8)} ${(r.ms / 1000).toFixed(1)}s  ${r.summary}`);
  if (!r.ok) console.log(r.detail.slice(0, 1500));
}
if (!process.argv.includes("--keep")) removeJob(dir);
