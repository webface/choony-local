import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
// The host side: every run of AI-written code goes into a fresh container that is thrown away after.
// Gate runs get no network. Deploy runs get network (to reach the broker) but no secrets.
import { spawn } from "node:child_process";

const IMAGE = process.env.PROOFBOX_SANDBOX_IMAGE ?? "proofbox-runner:local";
const DOCKER = process.env.PROOFBOX_DOCKER ?? "docker";
const BASE = ["run", "--rm", "-i", "--user", "65534:65534", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
  "--pids-limit", "512", "--memory", "4g", "--cpus", "2", "-e", "HOME=/tmp", "-e", "PROOFBOX_JOBS=/tmp/jobs"];

const REMOTE = process.env.PROOFBOX_SANDBOX_URL;

// On Cloudflare: one fresh gates container per call. A dropped call (container start, network)
// is retried twice; deploys are not retried here (ship reports the error instead).
function postJson(url, body, timeoutMs) {
  const u = new URL(url), payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)({ hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, method: "POST", timeout: timeoutMs,
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } }, (res) => {
      let b = ""; res.setEncoding("utf8"); res.on("data", (c) => (b += c));
      res.on("end", () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, j }); }); res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`the sandbox did not answer within ${Math.round(timeoutMs / 60000)} minutes`)));
    req.on("error", reject);
    req.end(payload);
  });
}

async function remote(job, timeoutMs) {
  const tries = job.op === "gates" && !job.deep ? 3 : 1;
  let last;
  for (let i = 0; i < tries; i++) {
    const started = Date.now();
    try {
      // Plain http, not fetch: fetch gives up after 300 s without response headers, and a proof
      // may take its full six minutes before the container answers.
      const r = await postJson(REMOTE, job, timeoutMs);
      const j = r.j;
      if (j && !(job.op === "gates" && j.error && !j.results)) return j;
      last = new Error(j?.error ?? `the sandbox answered ${r.status} without a result`);
    } catch (e) { last = e; }
    if (Date.now() - started > 60_000) break; // slow failure: a timeout, not a dropped call
    await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
  }
  throw last;
}

export function inSandbox(job, { network = false, timeoutMs = 900_000 } = {}) {
  if (REMOTE) return remote(job, timeoutMs);
  const args = [...BASE, ...(network ? ["--add-host", "host.docker.internal:host-gateway"] : ["--network", "none"]), IMAGE, "node", "/app/runner/src/sandbox.mjs"];
  return new Promise((resolve, reject) => {
    const c = spawn(DOCKER, args, { stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_HOST: process.env.DOCKER_HOST ?? "" } });
    let out = "", err = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (err += d));
    const t = setTimeout(() => c.kill("SIGKILL"), timeoutMs);
    c.on("error", (e) => { clearTimeout(t); reject(new Error(`the sandbox could not start (${e.message}): is Docker running?`)); });
    c.on("close", (code) => {
      clearTimeout(t);
      const i = out.lastIndexOf("@@PROOFBOX@@");
      if (i < 0) return reject(new Error(`the sandbox ended without a result (exit ${code}): ${err.slice(-400)}`));
      try { resolve(JSON.parse(out.slice(i + 12).trim())); } catch (e) { reject(e); }
    });
    c.stdin.end(JSON.stringify(job));
  });
}

export const gatesIn = (files, ids, gates, { lock, deep } = {}) => inSandbox({ op: "gates", files, ids, gates, lock, deep }).then((r) => { if (r.error) throw new Error(r.error); return r.results; });
