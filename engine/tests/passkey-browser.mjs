// Passkeys in a real browser (Chrome with a virtual authenticator, through Playwright): a member adds a
// passkey from their account, signs out, and signs in with it alone. Start the studio preview on 8933
// (PREVIEW_OWNER=owner@kiln.test, invite list seeded by studio-native-seed.mjs), then run this from a
// folder that has playwright installed: node passkey-browser.mjs [screenshot dir]
import { chromium } from "playwright";
const B = "http://localhost:8933";
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, locale: "en" });
const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
const cdp = await ctx.newCDPSession(p);
await cdp.send("WebAuthn.enable"); const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await ctx.addCookies([{ name: "pv", value: Buffer.from(JSON.stringify({ e: "bob@kiln.test", n: "Bob" })).toString("base64url"), url: B }]);
await p.goto(B, { waitUntil: "networkidle" });
await p.click("#acct"); await p.waitForTimeout(400);
await p.click("#pkAdd"); await p.waitForTimeout(1500);
const listed = await p.$$eval(".pk b", (x) => x.map((y) => y.textContent));
console.log("listed after add:", listed);
await p.screenshot({ path: (process.argv[2] || "/tmp") + "/pk-account.png" });
// Sign out, then in with the passkey only.
await ctx.clearCookies(); await p.goto(B, { waitUntil: "networkidle" });
const before = await p.evaluate(() => fetch("/auth/me").then((r) => r.json()));
await p.click("#signin"); await p.waitForTimeout(300);
await p.screenshot({ path: (process.argv[2] || "/tmp") + "/pk-signin.png" });
await p.click("#pkIn"); await p.waitForTimeout(1500);
const after = await p.evaluate(() => fetch("/auth/me").then((r) => r.json()));
console.log("before:", before.signedIn, "after:", after.signedIn, after.handle || "");
const creds = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
console.log("authenticator holds", creds.credentials.length, "credential(s), sign count", creds.credentials[0]?.signCount);
console.log("errors", errs);
await b.close();
