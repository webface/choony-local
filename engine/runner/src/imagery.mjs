// Brand imagery for a built app, made on the runner with the owner's fal key (never sent to the sandbox
// or the app). Logo: Recraft V4.1 text-to-vector (his pick for logos). Hero: FLUX Pro.
import { readFileSync, existsSync } from "node:fs";
import { cleanLogoSvg } from "./svgClean.ts";

const KEY_FILE = `${process.env.HOME}/.config/fal/key`;
const key = () => process.env.FAL_KEY || (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, "utf8").trim() : "");
export const imageryAvailable = () => !!key();

async function fal(model, input, timeoutMs = 120_000) {
  const r = await fetch(`https://fal.run/${model}`, {
    method: "POST", signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: `Key ${key()}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fal ${model}: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  const url = j.images?.[0]?.url ?? j.image?.url;
  if (!url) throw new Error(`fal ${model}: no image in the answer`);
  const img = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  return { bytes: Buffer.from(await img.arrayBuffer()), type: img.headers.get("content-type") ?? j.images?.[0]?.content_type ?? "" };
}

// The look follows each app's own brand: no colour rules here.

export async function makeImagery(brand, emit = () => {}) {
  if (!key()) return {};
  const out = {}, jobs = [];
  if (brand?.logo) jobs.push((async () => {
    emit({ type: "image", name: "logo", state: "start" });
    const { bytes } = await fal("fal-ai/recraft/v4.1/text-to-vector", { prompt: `${brand.logo}. App icon mark only, no words or letters, centred, flat vector, ${brand.accent ? `main colour ${brand.accent}` : "one strong colour"}.` });
    const svg = cleanLogoSvg(bytes.toString("utf8"));
    out.logo = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    emit({ type: "image", name: "logo", state: "done", kb: Math.round(svg.length / 1024) });
  })().catch((e) => emit({ type: "image", name: "logo", state: "failed", error: String(e.message).slice(0, 200) })));
  if (brand?.hero) jobs.push((async () => {
    emit({ type: "image", name: "hero", state: "start" });
    const { bytes, type } = await fal("fal-ai/flux-pro/v1.1", { prompt: `${brand.hero}. Natural, well-lit photograph.${brand.accent ? ` Hints of ${brand.accent}.` : ""} No text, no logos, no watermarks.`, image_size: "landscape_16_9", output_format: "jpeg", safety_tolerance: "2" });
    out.hero = `data:${type.startsWith("image/") ? type : "image/jpeg"};base64,${bytes.toString("base64")}`;
    emit({ type: "image", name: "hero", state: "done", kb: Math.round(bytes.length / 1024) });
  })().catch((e) => emit({ type: "image", name: "hero", state: "failed", error: String(e.message).slice(0, 200) })));
  await Promise.all(jobs);
  return out;
}
