// Fixed by Choony: the app's home-screen icon. Phones want a square PNG ("Add to Home Screen" on an
// iPhone ignores SVG), so the brand logo is drawn at 512 px on a pale tint of the brand colour,
// the same look as the native app's icon. Our code, run at ship time; returns null when it can't.
const hex = (s) => (/^#[0-9a-f]{6}$/i.test(s ?? "") ? s : null);
function tint(accent, k = 0.86) {
  const n = parseInt(accent.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * k));
  return "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
}
export async function homeIcon(logoUri, accent) {
  if (!/^data:image\/(svg\+xml|png|jpeg|webp);base64,/.test(logoUri ?? "")) return null;
  try {
    const { Resvg } = await import("@resvg/resvg-js");
    const bg = tint(hex(accent) ?? "#3499cc");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/><image x="80" y="80" width="352" height="352" preserveAspectRatio="xMidYMid meet" xlink:href="${logoUri}"/></svg>`;
    const png = new Resvg(svg, { fitTo: { mode: "width", value: 512 } }).render().asPng();
    return png.length > 600 ? "data:image/png;base64," + Buffer.from(png).toString("base64") : null;
  } catch { return null; }
}
