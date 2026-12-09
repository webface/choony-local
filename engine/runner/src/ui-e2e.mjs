// Drives the real app in a browser: brief → grill (recommended answers) → build → ship.
// Usage: node runner/src/ui-e2e.mjs <otpId> <code> [brief]   (Vite on :5173, runner on :8790)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire("./package.json");
const pw = require("playwright");
const [otpId, code, brief = "A tool library for a neighbourhood where nobody can borrow more than two tools at once"] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://127.0.0.1:5173";
const ENGINE = process.env.ENGINE ?? "chromium", DEVICE = process.env.DEVICE;
const PREFIX = process.env.PREFIX ?? "";
const shots = new URL("../../shots/", import.meta.url).pathname; mkdirSync(shots, { recursive: true });

const auth = process.env.AUTH_FILE ? JSON.parse((await import("node:fs")).readFileSync(process.env.AUTH_FILE, "utf8")) : await (await fetch("https://proofbox.example.com/api/collections/users/auth-with-otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ otpId, password: code }) })).json();
if (!auth.token) { console.log("sign-in failed", JSON.stringify(auth).slice(0, 200)); process.exit(1); }
const browser = await pw[ENGINE].launch({ headless: true });
const ctx = await browser.newContext({ ...(DEVICE ? pw.devices[DEVICE] : { viewport: { width: 1440, height: 920 }, deviceScaleFactor: 2 }),
  storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: "pocketbase_auth", value: JSON.stringify({ token: auth.token, record: auth.record }) }, { name: "pb_lang", value: "en" }] }] } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));
const t0 = Date.now(); const at = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
const shot = (n) => page.screenshot({ path: `${shots}${PREFIX}${n}.png` });

await page.goto(BASE + "/");
await page.fill("#brief", brief);
await shot("01-home");
await page.click("form.ask button.primary");
await page.waitForURL(/\/p\//);
console.log(at(), "project", page.url());
let n = 0;
for (;;) {
  const what = await Promise.race([
    page.waitForSelector(".card .opts button.rec:not([disabled])", { timeout: 120000 }).then(() => "card"),
    page.waitForSelector(".bench .primary.big", { timeout: 120000 }).then(() => "build"),
  ]);
  if (what === "build") break;
  n++;
  const q = await page.textContent(".card h2");
  const a = await page.textContent(".card .opts button.rec .opt-label");
  console.log(at(), `Q${n}: ${q}\n      → ${a.replace("Recommended", "").trim()}`);
  if (n === 2) await shot("02-grill");
  await page.click(".card .opts button.rec");
  await page.waitForTimeout(400);
}
await shot("03-ready");
console.log(at(), "grill done; building");
await page.click(".bench .primary.big");
await page.waitForTimeout(8000); await shot("04-building");
const end = await Promise.race([
  page.waitForSelector(".ok-line", { timeout: 1800000 }).then(() => "green"),
  page.waitForSelector(".card.from-proof", { timeout: 1800000 }).then(() => "proof-question"),
  page.waitForSelector(".stage .err, .upgrade", { timeout: 1800000 }).then(() => "error"),
]);
console.log(at(), "build ended:", end, (await page.textContent(".gates")).replace(/\s+/g, " ").slice(0, 300));
await shot("05-" + end);
if (end === "proof-question") {
  console.log("   proof question:", await page.textContent(".card h2"));
  await page.click(".card .opts button.rec");
  await page.waitForSelector(".ok-line", { timeout: 1800000 });
  await shot("05b-green");
}
if (end !== "error" && (await page.$(".shipbox .primary.big"))) {
  await page.click(".shipbox .primary.big");
  await page.waitForSelector(".live-frame iframe", { timeout: 600000 });
  console.log(at(), "live:", await page.getAttribute(".live-frame iframe", "src"));
  await page.waitForTimeout(6000);
  await shot("06-live");
}
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(800); await shot("07-phone");
console.log(at(), "done; shots in", shots);
await browser.close();
