// Fixed by Proofbox: one Worker per app stage.
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import AppWorker from "./server/Worker.ts";

export default Alchemy.Stack(
  "Proofbox",
  { providers: Layer.mergeAll(Cloudflare.providers(), DomainCloudflare.providers()), state: Alchemy.localState() },
  Effect.gen(function* () {
    const worker = yield* AppWorker;
    return { url: worker.url };
  }),
);
