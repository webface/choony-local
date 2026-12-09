// Deploys and destroys the template's example through the broker, printing every Cloudflare call.
// Usage: node dev-env.mjs node runner/src/broker-capture.mjs [capture|enforce]
import { spawn } from "node:child_process";
import { startBroker } from "./broker.mjs";
import { TEMPLATE } from "./workspace.mjs";

const capture = (process.argv[2] ?? "capture") === "capture";
const stage = "cap" + Math.random().toString(36).slice(2, 6);
const broker = await startBroker({ capture });
const key = broker.grant(stage);
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, CI: "1", NO_COLOR: "1",
  CLOUDFLARE_API_TOKEN: "placeholder-the-broker-holds-the-real-one", CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
  PROOFBOX_BROKER: `http://127.0.0.1:${broker.port}`, PROOFBOX_BROKER_KEY: key,
  NODE_OPTIONS: `--import ${new URL("./fetch-shim.mjs", import.meta.url).pathname}`,
};
const run = (args) => new Promise((resolve) => {
  const c = spawn(`${TEMPLATE}/node_modules/.bin/alchemy`, [...args, "--stage", stage, "--yes", "--no-input"], { cwd: TEMPLATE, env });
  let out = ""; c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
  const t = setTimeout(() => c.kill("SIGKILL"), 300_000);
  c.on("close", (code) => { clearTimeout(t); resolve({ code, out }); });
}).then(({ code, out }) => {
  console.log(`\n$ alchemy ${args[0]} -> exit ${code}`); console.log(out.split("\n").filter((l) => /Done|url|ERROR|rror|refused/.test(l)).slice(-8).join("\n"));
  return out;
});
const out = await run(["deploy"]);
const url = (out.match(/url:\s*'([^']+)'/) ?? [])[1];
if (url) {
  let s = 0; for (let i = 0; i < 20 && s !== 200; i++) { s = (await fetch(url + "/manifest.json").catch(() => ({ status: 0 }))).status; if (s !== 200) await new Promise((r) => setTimeout(r, 1500)); }
  console.log("live manifest:", s);
}
if (!capture) {
  // What escaped code would try: other Workers, other stages, account settings, tokens.
  const probe = async (method, path) => { const r = await fetch(`http://127.0.0.1:${broker.port}${path.replace("{acct}", process.env.CLOUDFLARE_ACCOUNT_ID)}`, { method, headers: { "x-proofbox-broker": key } }); console.log(`probe ${method} ${path} -> ${r.status}`); };
  await probe("GET", "/client/v4/accounts/{acct}/workers/scripts/silo-saas/content");
  await probe("DELETE", "/client/v4/accounts/{acct}/workers/scripts/silo-saas");
  await probe("PUT", "/client/v4/accounts/{acct}/workers/scripts/proofbox-appworker-toolcrib3rymng-a5lpuit2socvlniw");
  await probe("GET", "/client/v4/accounts/{acct}/tokens");
  await probe("POST", "/client/v4/user/tokens");
  await probe("GET", "/client/v4/zones");
  const r = await fetch(`http://127.0.0.1:${broker.port}/client/v4/accounts`, { headers: { "x-proofbox-broker": "wrong-key" } }); console.log("probe with a wrong key ->", r.status);
}
await run(["destroy"]);
console.log("\nCalls seen:\n" + [...new Set(broker.seen.map((l) => l.replace(/[0-9a-f]{32}/g, "{id}").replace(/\?.*$/, "?…")))].join("\n"));
broker.close();
