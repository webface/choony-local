import { request as httpRequest } from "node:http";
// One place that talks to the model (OpenRouter). The key never leaves the runner.
const MODEL = process.env.PROOFBOX_MODEL ?? "deepseek/deepseek-v4.1-flash-1017";
// Builds run on a stronger model than the interview: measured 2026-12-03 on an app the cheap
// model could not finish, it passed in 19 tries for about US$0.04 (see AGENTS.md).
export const BUILD_MODEL = process.env.PROOFBOX_BUILD_MODEL ?? "openai/gpt-5.6-luna";
const KEY = process.env.OPENROUTER_API_KEY;

// Models a build may be run on (an admin can pick one per build; everyone else gets the default).
export const MODELS = [MODEL, BUILD_MODEL, "anthropic/claude-haiku-5.5", "anthropic/claude-sonnet-5.5", "openai/gpt-5.6-luna", "deepseek/deepseek-v4-pro-0813", "qwen/qwen3.8-flash", "z-ai/glm-5.3-flash", "google/gemini-3.8-flash"];
// The long fixed instructions are marked cacheable where the provider bills cached input lower.
const cached = (model, messages) => !model.startsWith("anthropic/") ? messages : messages.map((m, i) => (i === 0 && m.role === "system" && typeof m.content === "string" ? { ...m, content: [{ type: "text", text: m.content, cache_control: { type: "ephemeral" } }] } : m));

// Local route (laptop R&D, branch local-qwen): "local/<name>" goes to an OpenAI-compatible server on this machine.
// Nothing leaves the laptop; cost is 0.
const LOCAL_URL = process.env.PROOFBOX_LOCAL_URL ?? "http://127.0.0.1:8114/v1/chat/completions";
// A key means a gateway (LiteLLM, for example), which also takes the same thinking settings OpenCode sends.
const LOCAL_KEY = process.env.PROOFBOX_LOCAL_KEY ?? "";
if (MODEL.startsWith("local/")) MODELS.push(MODEL);
if (BUILD_MODEL.startsWith("local/")) MODELS.push(BUILD_MODEL);
export const usage = { calls: 0, prompt: 0, completion: 0, ms: 0 };
async function localChat(use, messages, { tools, json, maxTokens, signal, retry }) {
  const t0 = Date.now();
  // Plain http (not fetch): a busy local model can take minutes before the first byte, and fetch
  // gives up on headers after 300 s. Cut off after 60 minutes or when the build is cancelled.
  const payload = JSON.stringify({ model: use.slice(6), messages, max_tokens: Math.max(maxTokens, 24000), temperature: 0.6, ...(LOCAL_KEY ? { reasoning_effort: "low", chat_template_kwargs: { enable_thinking: true } } : {}),
    ...(tools ? { tools } : {}), ...(json ? { response_format: { type: "json_object" } } : {}) });
  const { status, j } = await new Promise((resolve, reject) => {
    const u = new URL(LOCAL_URL);
    const req = httpRequest({ hostname: u.hostname, port: u.port, path: u.pathname, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload), ...(LOCAL_KEY ? { Authorization: `Bearer ${LOCAL_KEY}` } : {}) }, timeout: 3_600_000 }, (res) => {
      let b = ""; res.setEncoding("utf8"); res.on("data", (c) => (b += c)); res.on("end", () => { let j = {}; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, j }); }); res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("local model timed out after 60 minutes")));
    req.on("error", reject);
    signal?.addEventListener("abort", () => req.destroy(new Error("cancelled")), { once: true });
    req.end(payload);
  });
  // The model sometimes writes a tool call whose JSON is broken (a long file with a missing quote).
  // llama.cpp answers 500; ask again (twice at most) with a note instead of failing the whole build.
  if (status === 500 && /parse tool call/i.test(JSON.stringify(j)) && (retry ?? 0) < 2)
    return localChat(use, [...messages, { role: "user", content: "Your last tool call was not valid JSON (a string was cut off or a quote was not escaped). Make the call again; if a file is long, keep it shorter or escape every quote and newline." }], { tools, json, maxTokens, signal, retry: (retry ?? 0) + 1 });
  if (status !== 200 || !j.choices?.[0]?.message) throw new Error(`local model call failed (${status}): ${JSON.stringify(j).slice(0, 300)}`);
  usage.calls++; usage.prompt += j.usage?.prompt_tokens ?? 0; usage.completion += j.usage?.completion_tokens ?? 0; usage.ms += Date.now() - t0;
  const m = j.choices[0].message; delete m.reasoning_content;
  return { message: m, cost: 0 };
}

export async function chat(messages, { tools, json, maxTokens = 16000, signal, model } = {}) {
  const use = MODELS.includes(model) ? model : MODEL;
  if (use.startsWith("local/")) return localChat(use, messages, { tools, json, maxTokens, signal });
  if (!KEY) throw new Error("OPENROUTER_API_KEY is not set");
  for (let attempt = 0; ; attempt++) {
    // A call that hangs is cut off after four minutes instead of holding the build forever.
    const limit = AbortSignal.timeout(240_000), both = signal ? AbortSignal.any([signal, limit]) : limit;
    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST", signal: both,
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", "X-Title": "Choony", "HTTP-Referer": "https://choony.app" },
      body: JSON.stringify({
        model: use, messages: cached(use, messages), max_tokens: maxTokens, usage: { include: true }, provider: { sort: "throughput", data_collection: "deny", zdr: true },
        reasoning: { effort: "low", exclude: true },
        ...(tools ? { tools } : {}), ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
    }).catch((e) => { if (signal?.aborted) throw e; return { ok: false, status: 599, json: async () => ({ error: String(e.message ?? e) }) }; });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.choices?.[0]?.message) return { message: j.choices[0].message, cost: j.usage?.cost ?? 0 };
    if (attempt >= 2 || (r.status && r.status < 500 && r.status !== 429)) throw new Error(`model call failed (${r.status}): ${JSON.stringify(j).slice(0, 300)}`);
    await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
  }
}

export function parseJson(text) {
  const s = String(text ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  return JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1));
}
