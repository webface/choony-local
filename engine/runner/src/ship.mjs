// Ship: every gate runs again on the files given (a green from earlier never counts), then Alchemy
// deploys, all inside one throwaway container that holds no secret. It reaches Cloudflare only
// through the broker, with a one-time key that works for this app's own resources and nothing else.
import { inSandbox } from "./sandboxed.mjs";

const STAGE = /^[a-z][a-z0-9]{2,19}$/;
let broker = null;
export function useBroker(b) { broker = b; }
const brokerFor = (stage) => {
  if (process.env.PROOFBOX_SANDBOX_URL) return { key: null, spec: { url: "intercept", key: "", account: process.env.CLOUDFLARE_ACCOUNT_ID } };
  if (!broker) throw new Error("the deploy broker is not running");
  const key = broker.grant(stage);
  return { key, spec: { url: `http://${process.env.PROOFBOX_BROKER_HOST ?? "host.docker.internal"}:${broker.port}`, key, account: process.env.CLOUDFLARE_ACCOUNT_ID } };
};

// The app's file-store key comes from the Worker (on Cloudflare) through an intercepted host.
async function filesKey(project) {
  if (!process.env.PROOFBOX_SANDBOX_URL) return null;
  const r = await fetch("http://keys.proof/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project }) }).catch(() => null);
  const j = r?.ok ? await r.json() : null;
  return j?.key ? { project, key: j.key, base: j.base } : null;
}

export async function ship({ project, secret, relay, owner, files, decisions, brief, title, stage, state, assets, emit }) {
  if (!STAGE.test(stage)) throw new Error("stage must be 3-20 lowercase letters and digits, starting with a letter");
  emit({ type: "phase", name: "verify" });
  const { key, spec } = brokerFor(stage);
  try {
    const rules = { title, brief, rules: decisions.map((d) => ({ id: d.id, branch: d.branch, story: d.story, always: d.always, refusal: d.refusal })),
      // Server-only (never in the manifest): what the app's sign-in signs with and where it asks for emails.
      auth: secret ? { project, secret, relay, owner: owner ?? "" } : null,
      files: secret ? await filesKey(project) : null };
    const r = await inSandbox({ op: "deploy", files, ids: decisions.filter((d) => d.kind !== "setup").map((d) => d.id), rules, stage, state, assets: assets ?? {}, broker: spec }, { network: true });
    for (const g of r.results ?? []) emit({ type: "gate", name: g.name, ok: g.ok, ms: g.ms, summary: g.summary });
    if (r.error && !r.results) throw new Error(r.error);
    if (!(r.results ?? []).every((g) => g.ok)) return { shipped: false, reason: "a gate failed: nothing was deployed" };
    for (const line of r.log ?? []) emit({ type: "log", line });
    if (!r.shipped) throw new Error("deploy failed: " + (r.error ?? "see log"));
    emit({ type: "phase", name: "live" });
    let live = false;
    for (let ok = 0, i = 0; i < 40 && ok < 3; i++) {
      const s = (await fetch(`${r.url}/manifest.json`).catch(() => ({ status: 0 }))).status;
      ok = s === 200 ? ok + 1 : 0; live = ok >= 3;
      if (!live) await new Promise((res) => setTimeout(res, 1500));
    }
    const proof = r.results.find((g) => g.name === "proof")?.report?.rules ?? [];
    return { shipped: true, url: r.url, live, state: r.state, proof };
  } finally { if (key) broker.revoke(key); }
}

export async function destroy({ stage, state, files, emit }) {
  if (!STAGE.test(stage)) throw new Error("bad stage");
  const { key, spec } = brokerFor(stage);
  try {
    const r = await inSandbox({ op: "destroy", stage, state, files, broker: spec }, { network: true });
    for (const line of r.log ?? []) emit({ type: "log", line });
    return { destroyed: !!r.destroyed };
  } finally { if (key) broker.revoke(key); }
}
