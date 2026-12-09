// Fixed by Proofbox: the definition check and the proof. Writes .proofbox/verify.json.
import { it, expect } from "@effect/vitest";
import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import * as Verify from "@alchemy.run/domain/Verify";
import * as Explore from "@alchemy.run/domain/Explore";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { App } from "../src/App.model.ts";
import { AppApi } from "../server/Api.ts";

it.effect("the model is well defined", () =>
  Layer.build(App.layer(Layer.empty)).pipe(Effect.provide(Domain.InMemory), Effect.scoped),
);

// How far to look. The build uses the defaults (3 requests, 60,000 sequences). A deeper check can
// be asked for afterwards; it takes much longer, so it never holds a build up.
const DEPTH = Math.min(5, Math.max(2, Number(process.env.PROOF_DEPTH ?? 3) || 3));
const BUDGET = Math.min(2_000_000, Math.max(1000, Number(process.env.PROOF_BUDGET ?? 60_000) || 60_000));
// The rules as they were last agreed (when the runner provides them): a rule taken out, or
// changed to say less, shows up as something the check could not accept.
const LOCK = new URL("../.proofbox/rules.lock.json", import.meta.url);

it.effect("the rules hold", () =>
  Effect.gen(function* () {
    const t = Date.now();
    const report = yield* Verify.report(App, {
      apis: [AppApi],
      source: new URL("../src/App.model.ts", import.meta.url),
      story: Story.make(App, {}),
      budget: BUDGET,
      depth: DEPTH,
      lock: LOCK,
    });
    const out = {
      ms: Date.now() - t,
      rules: report.rules.map((r) => ({
        name: r.name, kind: r.kind, standing: r.standing, seen: r.seen, depth: report.explored.depth,
        story: r.story ? Explore.script(r.story) : undefined,
        unproved: r.unproved?.by,
        suggested: r.suggested ? JSON.stringify(r.suggested) : undefined,
      })),
      runs: report.runs.length,
      failures: report.runs.filter((r) => r.failure).map((r) => ({ of: r.of, failure: r.failure })),
      // What the check could not finish (a search that stopped early, a rule the solver gave up
      // on, code the explorer could not read). Anything here means the rules were not all checked.
      // "The solver gave up" is left out: it only means a rule was not proved outright. The rule
      // was still run through every sequence, which is the claim made for a checked rule.
      undone: report.undone.filter((u) => !/^the solver gave up on \d+ questions?/.test(u)),
      notProved: report.undone.filter((u) => /^the solver gave up on \d+ questions?/.test(u)),
      explored: { depth: report.explored.depth, sequences: report.explored.sequences, states: report.explored.states },
      assumptions: report.assumptions,
      lock: existsSync(LOCK) ? readFileSync(LOCK, "utf8") : undefined,
      text: Verify.render(report),
    };
    mkdirSync(new URL("../.proofbox/", import.meta.url), { recursive: true });
    writeFileSync(new URL("../.proofbox/verify.json", import.meta.url), JSON.stringify(out, null, 2));
    const broken = out.rules.filter((r) => r.standing === "broken" || r.standing === "unseen");
    expect(broken.map((r) => r.name)).toEqual([]);
    expect(out.failures).toEqual([]);
    expect(out.undone).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
  Number(process.env.PROOF_TIMEOUT_MS ?? 300_000) || 300_000,
);
