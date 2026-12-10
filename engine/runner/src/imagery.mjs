// Brand imagery for a built app, made on the host with the owner's fal key (never sent to the
// sandbox or the app). Logo: Recraft V4.1 text-to-vector. Hero: FLUX Pro.
import { readFileSync, existsSync } from "node:fs";
import { cleanLogoSvg } from "./svgClean.ts";

const KEY_FILE = `${process.env.HOME}/.config/fal/key`;
// The studio's settings set the key (useFalKey); otherwise FAL_KEY or ~/.config/fal/key.
let setKey = null;
export function useFalKey(k) { setKey = k === undefined ? null : String(k ?? ""); }
const key = () => (setKey !== null ? setKey : process.env.FAL_KEY || (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, "utf8").trim() : ""));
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

// One picture from a prompt the person wrote or refined: "logo" (a vector mark) or "hero" (a photo).
export async function makeImage(kind, prompt, brand = {}) {
  if (!key()) throw new Error("images are off: add a fal key in Settings → Images");
  prompt = String(prompt ?? "").trim().slice(0, 900);
  if (prompt.length < 4) throw new Error("describe the picture first");
  if (kind === "logo") {
    const { bytes } = await fal("fal-ai/recraft/v4.1/text-to-vector", { prompt: `${prompt}. App icon mark only, no words or letters, centred, flat vector, ${brand.accent ? `main colour ${brand.accent}` : "one strong colour"}.` });
    return `data:image/svg+xml;base64,${Buffer.from(cleanLogoSvg(bytes.toString("utf8"))).toString("base64")}`;
  }
  if (kind === "hero") {
    const { bytes, type } = await fal("fal-ai/flux-pro/v1.1", { prompt: `${prompt}. No text, no logos, no watermarks.`, image_size: "landscape_16_9", output_format: "jpeg", safety_tolerance: "2" });
    return `data:${type.startsWith("image/") ? type : "image/jpeg"};base64,${bytes.toString("base64")}`;
  }
  throw new Error("unknown picture");
}

export async function makeImagery(brand, emit = () => {}, ui = null, brief = "") {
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
  // Pictures for lists shown as cards or tiles without a photo column: four per list, small and square,
  // so a row gets a real picture instead of a letter (assets "art<list letter><n>", picked by the page).
  const lists = (ui?.screens ?? []).flatMap((s) => (s.sections ?? []).filter((x) => x.type === "list").map((x) => ({ x, screen: s })));
  // Abstract on purpose: rows are added later by people, so a picture of a thing would often be the wrong thing.
  const SHOTS = ["layered paper-cut shapes", "soft gradient with bold geometric forms", "risograph print texture with overlapping circles", "torn paper collage with clean edges"];
  lists.forEach(({ x, screen }, li) => {
    if (li > 25 || x.item?.image || !["cards", "tiles", undefined].includes(x.layout)) return;
    if (Object.keys(out).filter((k) => k.startsWith("art")).length + jobs.length > 14) return;
    const subject = `the mood of ${brand?.name ?? "a small community app"}${brief ? ` (${brief.slice(0, 120)})` : ""}`;
    for (let k = 0; k < 4; k++) jobs.push((async () => {
      const name = "art" + String.fromCharCode(97 + li) + String.fromCharCode(97 + k);
      const { bytes, type } = await fal("fal-ai/flux-pro/v1.1", { prompt: `Abstract artwork, ${SHOTS[k]}, evoking ${subject} without showing any recognisable object. ${brand?.accent ? `Palette built around ${brand.accent}${brand?.theme?.accent2 ? ` and ${brand.theme.accent2}` : ""}, ` : ""}${brand?.theme?.base === "dark" ? "deep dark background" : "light airy background"}. No text, no letters, no people, no objects.`, image_size: { width: 512, height: 512 }, output_format: "jpeg", safety_tolerance: "2" });
      out[name] = `data:${type.startsWith("image/") ? type : "image/jpeg"};base64,${bytes.toString("base64")}`;
      emit({ type: "image", name, state: "done", kb: Math.round(bytes.length / 1024) });
    })().catch((e) => emit({ type: "image", name: "list art", state: "failed", error: String(e.message).slice(0, 200) })));
  });
  await Promise.all(jobs);
  return out;
}
