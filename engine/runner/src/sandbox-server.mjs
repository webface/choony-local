// Entry point of a gates container on Cloudflare. Takes ONE job over HTTP, runs it with
// sandbox.mjs as user nobody, returns the result. The container has no internet and no secret;
// the Worker throws it away after the job.
import { createServer } from "node:http";
import { spawn } from "node:child_process";

const SANDBOX = new URL("./sandbox.mjs", import.meta.url).pathname;
const asNobody = process.getuid?.() === 0 ? { uid: 65534, gid: 65534 } : {};
let busy = false;

function runJob(raw) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [SANDBOX], {
      ...asNobody, stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: process.env.PATH, HOME: "/tmp", PROOFBOX_JOBS: "/tmp/jobs", PROOFBOX_TEMPLATE: process.env.PROOFBOX_TEMPLATE },
    });
    let out = "", err = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (err += d));
    const t = setTimeout(() => c.kill("SIGKILL"), 900_000);
    c.on("close", (code) => {
      clearTimeout(t);
      const i = out.lastIndexOf("@@PROOFBOX@@");
      if (i < 0) return resolve({ error: `the sandbox ended without a result (exit ${code}): ${err.slice(-400)}` });
      try { resolve(JSON.parse(out.slice(i + 12).trim())); } catch (e) { resolve({ error: String(e) }); }
    });
    c.stdin.end(raw);
  });
}

createServer((req, res) => {
  if (req.method === "GET") return res.writeHead(200).end("ok");
  if (req.method !== "POST" || req.url !== "/run") return res.writeHead(404).end();
  if (busy) return res.writeHead(409).end(JSON.stringify({ error: "one job per container" }));
  busy = true;
  let raw = "";
  req.on("data", (d) => { raw += d; if (raw.length > 12_000_000) req.destroy(); });
  req.on("end", async () => {
    const r = await runJob(raw);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(r));
  });
}).listen(8080, "0.0.0.0", () => console.log("gates container ready"));
