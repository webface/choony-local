// Restyle an app: Qwen picks its look and list layouts. Only design keys are taken from the reply,
// so rules, permissions, prices and commands cannot change. Usage: node studio/restyle.mjs <projectId>...
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEYFILE = (process.env.CHOONY_LLM_KEYFILE ?? "~/.config/opencode/spark.key").replace(/^~/, process.env.HOME);
process.env.PROOFBOX_MODEL ??= process.env.CHOONY_MODEL ?? "local/qwen38";
process.env.PROOFBOX_LOCAL_URL ??= "http://127.0.0.1:4000/v1/chat/completions";
process.env.PROOFBOX_LOCAL_KEY ??= fs.readFileSync(KEYFILE, "utf8").trim();
const { chat, parseJson } = await import(path.join(ROOT, "engine/runner/src/model.mjs"));
const { uiCheck } = await import(path.join(ROOT, "engine/runner/src/uigate.mjs"));
const prompt = fs.readFileSync(path.join(ROOT, "engine/runner/src/build.mjs"), "utf8");
const DESIGN = prompt.slice(prompt.indexOf("- Design:"), prompt.indexOf("- Never show an id"));
const LIST_KEYS = ["layout", "group", "groups", "columns", "money", "signed", "amount", "avatar", "date", "title", "item", "empty"];

for (const id of process.argv.slice(2)) {
  const file = path.join(ROOT, "data/projects", id + ".json"), p = JSON.parse(fs.readFileSync(file, "utf8"));
  const spec = JSON.parse(p.files["ui/app.json"]);
  const shape = JSON.parse(p.shape ?? "null") ?? (await (await fetch(p.preview.url + "/manifest.json")).json()).shape;
  const views = (shape.views || []).map((v) => `${v.name}: ${Object.entries(v.state?.lists || {}).map(([l, cols]) => `${l}[${cols.map((c) => `${c.name}:${c.enum ? c.enum.join("|") : c.type}`).join(", ")}]`).join(" ")}`).join("\n");
  // Other apps on this machine: a new look must not repeat theirs (left alone, the model reaches for the same favourite every time).
  const taken = fs.readdirSync(path.join(ROOT, "data/projects")).filter((f) => f !== id + ".json").map((f) => { try { const o = JSON.parse(fs.readFileSync(path.join(ROOT, "data/projects", f), "utf8")); const t = o.ui?.brand?.theme; return t ? `${o.ui.brand.name}: look ${t.look}, display ${t.display ?? "default"}, cards ${t.cards ?? "default"}, texture ${t.texture ?? "default"}, background ${t.background ?? "default"}, accent ${o.ui.brand.accent}` : null; } catch { return null; } }).filter(Boolean);
  const ask = [
    { role: "system", content: `You are the art director for a small web app. You choose how it looks; you never change what it does.\n${DESIGN}\nReply with JSON only: {"brand": {"accent", "tagline", "theme": {...}}, "sections": {"<screen id>/<section index>": {design keys for that list: ${LIST_KEYS.join(", ")}}}, "why": "one sentence on the feel you chose"}. Only list sections may get design keys. Use only columns that exist.` },
    { role: "user", content: `The app: ${p.brief}\n\nIts screens now (ui/app.json):\n${JSON.stringify(spec, null, 1)}\n\nThe columns each view's lists have:\n${views}\n\nMake it unmistakably its own. Avoid the generic look.${taken.length ? `\n\nThese apps already exist and yours must not look like a sibling of any of them: a different look, a different display font, a different card style and texture, and a clearly different background tone and accent hue:\n${taken.join("\n")}` : ""}` },
  ];
  let out = null, problems = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await chat(attempt ? [...ask, { role: "user", content: "These problems were found, fix them and reply with the whole JSON again:\n" + problems.join("\n") }] : ask, { json: true, maxTokens: 6000, model: process.env.PROOFBOX_MODEL });
    let j = null; try { j = parseJson(r.message?.content ?? ""); } catch { problems = ["The reply was not JSON. Reply with the JSON object only."]; continue; }
    const next = JSON.parse(JSON.stringify(spec));
    if (j?.brand) { if (j.brand.theme) next.brand.theme = j.brand.theme; if (/^#[0-9a-f]{6}$/i.test(j.brand.accent ?? "")) next.brand.accent = j.brand.accent; if (typeof j.brand.tagline === "string" && j.brand.tagline.length < 90) next.brand.tagline = j.brand.tagline; }
    for (const [k, v] of Object.entries(j?.sections ?? {})) {
      const [sid, si] = k.split("/"), sec = next.screens.find((s) => s.id === sid)?.sections?.[+si];
      if (sec?.type !== "list" || !v || typeof v !== "object") continue;
      for (const key of LIST_KEYS) if (v[key] !== undefined && !(key === "title" && /[{}]/.test(String(v[key])))) sec[key] = key === "item" ? { ...sec.item, ...v.item } : v[key];
    }
    problems = uiCheck(next, shape);
    if (!problems.length) { out = { next, why: j?.why ?? "" }; break; }
  }
  if (!out) { console.log(id, "FAILED", problems.slice(0, 5).join(" | ")); continue; }
  p.files["ui/app.json"] = JSON.stringify(out.next, null, 2); p.ui = out.next;
  if (p.dir && fs.existsSync(path.join(p.dir, "ui"))) fs.writeFileSync(path.join(p.dir, "ui/app.json"), p.files["ui/app.json"]);
  fs.writeFileSync(file, JSON.stringify(p, null, 1));
  const th = out.next.brand.theme, lays = out.next.screens.flatMap((s) => s.sections.filter((x) => x.type === "list").map((x) => x.layout || "cards"));
  console.log(id, out.next.brand.name, "|", JSON.stringify(th), out.next.brand.accent, "| layouts:", lays.join(","), "|", out.why);
}
