// End to end against the real Worker (server/Worker.ts) on workerd, with relay.mjs standing in for Choony's backend.
import assert from "node:assert/strict"; import fs from "node:fs"; import { createHmac } from "node:crypto";
import * as M from "../template/server/more.ts";
const B = "http://localhost:1337", R = "http://127.0.0.1:8940", SECRET = fs.readFileSync(process.env.APP_SECRET_FILE ?? ".secret", "utf8").trim();
let passed = 0; const t = async (name: string, f: () => any) => { try { await f(); passed++; console.log("ok  ", name); } catch (e: any) { console.log("FAIL", name, "\n     ", String(e.message).split("\n").slice(0, 8).join("\n      ")); process.exitCode = 1; } };
const req = async (path: string, o: { tok?: string; body?: any; method?: string } = {}) => { const r = await fetch(B + path, { method: o.method ?? (o.body ? "POST" : "GET"), headers: { "content-type": "application/json", ...(o.tok ? { authorization: `Bearer ${o.tok}` } : {}) }, ...(o.body ? { body: JSON.stringify(o.body) } : {}), redirect: "manual" }); return { status: r.status, j: (await r.json().catch(() => ({}))) as any, h: r.headers }; };
const relay = async () => (await fetch(R + "/log")).json() as Promise<any>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The owner signs in with the emailed link (made here with the app's secret, as Choony's relay would send it).
const linkSession = async (email: string, name: string) => { const x = Math.floor(Date.now() / 1000) + 600, tt = createHmac("sha256", SECRET).update(`l|${email}|${name}|${x}`).digest("hex");
  const r = await fetch(`${B}/auth/link?e=${encodeURIComponent(email)}&n=${encodeURIComponent(name)}&x=${x}&t=${tt}`, { redirect: "manual" }); return /pf_s=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? ""; };
// Everyone else signs in as the phone app does: a code by email (read from the relay's mail), then /auth/code.
const codeSession = async (email: string, name: string) => { const s = await req("/auth/start", { body: { email, name, client: "native" } }); if (!s.j.ok) return { error: s.j.error, status: s.status };
  const m = (await relay()).mail.filter((x: any) => x.email === email && x.kind === "code").at(-1); const c = await req("/auth/code", { body: { email, name, code: m.code } }); return { token: c.j.token as string }; };
const view = async (v: string, tok: string) => (await req(`/api/view/${v}/all`, { tok })).j.state?.items ?? [];
const tick = async () => { const r = await fetch(`${B}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("*/15 * * * *")}`); await wait(1500); return r.status; };
const H = 3600000, D = 24 * H, now = Date.now();
const owner = await linkSession("owner@kiln.test", "Owner");
let ann = "", bob = "", cat = "", dan = "";

await t("the owner's emailed link gives a session", async () => { assert.match(owner, /\.[a-f0-9]{64}$/); assert.equal((await req("/auth/me", { tok: owner })).j.owner, true); });
await t("invite-only: a stranger gets no code; invited people do", async () => {
  assert.equal((await codeSession("eve@x.test", "Eve")).error, "not_invited");
  const r = await req("/api/owner/invites", { tok: owner, body: { email: "ann@kiln.test bob@kiln.test cat@kiln.test dan@kiln.test" } });
  assert.equal(r.j.invited.length, 4);
  ann = (await codeSession("ann@kiln.test", "Ann")).token; bob = (await codeSession("bob@kiln.test", "Bob")).token; cat = (await codeSession("cat@kiln.test", "Cat")).token; dan = (await codeSession("dan@kiln.test", "Dan")).token;
  assert.ok(ann && bob && cat && dan);
  assert.ok((await relay()).mail.filter((m: any) => /invited/.test(m.line)).length >= 4, "invitations emailed");
});
await t("a weekly series, and classes for the tests", async () => {
  assert.equal((await req("/api/cmd/AddClass", { tok: owner, body: { classId: "wheel", name: "Wheel", startsAt: now + 3 * D, seats: 6, _repeat: 3 } })).j.made, 3);
  for (const [classId, startsAt, seats] of [["tiny", now + 5 * D, 2], ["soon", now + 20 * H, 6], ["old", now - H, 6]] as const) assert.equal((await req("/api/cmd/AddClass", { tok: owner, body: { classId, name: classId, startsAt, seats } })).j.ok, true);
  await wait(800);
  assert.deepEqual((await view("Classes", owner)).map((x: any) => x.classId).sort(), ["old", "soon", "tiny", "wheel", "wheel-2", "wheel-3"]);
});
await t("a member cannot run what the server runs by itself", async () => { assert.equal((await req("/api/cmd/CloseStarted", { tok: ann, body: { classId: "old", now: Date.now() } })).status, 403); });
await t("a paid booking runs once paid; the server's time is used", async () => {
  const r = await req("/api/pay/Book", { tok: ann, body: { classId: "wheel", at: 0 } });
  assert.match(r.j.url, /^https:\/\/checkout\.test\//); await wait(1500);
  const pay = (await relay()).pays.at(-1); assert.equal(pay.amount, 2000); assert.ok(pay.input.at > now - 60000, "at filled by the server"); assert.equal(pay.ran?.[0]?.ok, true, JSON.stringify(pay.ran));
  assert.ok((await view("Bookings", owner)).some((x: any) => x.classId === "wheel" && /^Ann/.test(x.by)));
});
await t("discount codes: half off through checkout, free without, counted when used", async () => {
  await req("/api/owner/codes", { tok: owner, body: { code: "spring", percent: 50 } }); await req("/api/owner/codes", { tok: owner, body: { code: "gift", percent: 100, max: 1 } });
  assert.equal((await req("/api/pay/Book", { tok: bob, body: { classId: "wheel", code: "nope" } })).j.error, "code_unknown");
  await req("/api/pay/Book", { tok: bob, body: { classId: "wheel", code: "spring" } }); await wait(1500);
  const p = (await relay()).pays.at(-1); assert.equal(p.amount, 1000); assert.equal(p.code, "SPRING");
  const free = await req("/api/pay/Book", { tok: cat, body: { classId: "wheel", code: "GIFT" } }); assert.equal(free.j.free, true, JSON.stringify(free.j));
  assert.equal((await req("/api/pay/Book", { tok: cat, body: { classId: "wheel-2", code: "gift" } })).j.error, "code_used_up");
  assert.deepEqual((await req("/api/owner/codes", { tok: owner })).j.codes.map((c: any) => [c.code, c.used]), [["SPRING", 1], ["GIFT", 1]]);
});
await t("cancel refunds that person's payment and seats the first person waiting, who is told", async () => {
  await req("/api/pay/Book", { tok: ann, body: { classId: "tiny" } }); await wait(1200); const annPay = (await relay()).pays.at(-1).id;
  await req("/api/pay/Book", { tok: bob, body: { classId: "tiny" } }); await wait(1200);
  assert.equal((await req("/api/cmd/Wait", { tok: cat, body: { classId: "tiny" } })).j.ok, true);
  await wait(800);
  const c = await req("/api/cmd/Cancel", { tok: ann, body: { classId: "tiny" } }); assert.equal(c.j.ok, true, JSON.stringify(c.j));
  const lg = await relay(); assert.deepEqual(lg.refunds.map((x: any) => x.pay), [annPay]);
  await wait(800);
  assert.deepEqual((await view("Bookings", owner)).filter((x: any) => x.classId === "tiny").map((x: any) => x.by.split(" ")[0]).sort(), ["Bob", "Cat"]);
  assert.ok(lg.mail.some((m: any) => m.email === "cat@kiln.test" && /seat opened/.test(m.line)), "Cat told");
  assert.ok(lg.mail.some((m: any) => m.email === "ann@kiln.test" && /refunded/.test(m.line)), "Ann told");
});
await t("the timer (cron) closes started classes and sends due reminders, once", async () => {
  await req("/api/pay/Book", { tok: bob, body: { classId: "soon" } }); await wait(1500);
  assert.equal(await tick(), 200);
  const rows = await view("Classes", owner);
  assert.deepEqual(rows.filter((x: any) => x.closed).map((x: any) => x.classId), ["old"]);
  const rem = (await relay()).mail.filter((m: any) => /tomorrow/.test(m.line)).map((m: any) => m.email);
  assert.deepEqual(rem, ["bob@kiln.test"], JSON.stringify(rem));
  await tick(); assert.equal((await relay()).mail.filter((m: any) => /tomorrow/.test(m.line)).length, 1, "once");
});
await t("tickets on the real server: QR, calendar, check-in once, staff only", async () => {
  const mine = await req("/api/tickets", { tok: bob }); const tk = mine.j.tickets.find((x: any) => x.title === "tiny");
  assert.ok(tk, JSON.stringify(mine.j));
  const png = Buffer.from(await (await fetch(`${B}/api/ticket/${tk.code}.png`)).arrayBuffer()); assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.match(await (await fetch(`${B}/api/ticket/${tk.code}.ics`)).text(), /BEGIN:VEVENT/);
  assert.match(await (await fetch(mine.j.calendar)).text(), /BEGIN:VCALENDAR/);
  assert.equal((await req("/api/checkin", { tok: cat, body: { code: tk.code } })).status, 403);
  assert.equal((await req("/api/checkin", { tok: owner, body: { code: tk.code } })).j.ok, true);
  assert.equal((await req("/api/checkin", { tok: owner, body: { code: tk.code } })).j.error, "already_in");
});
await t("a late cancel refunds less the fee, through the backend", async () => {
  await req("/api/pay/Book", { tok: cat, body: { classId: "soon" } }); await wait(1500); const pay = (await relay()).pays.at(-1).id;
  assert.equal((await req("/api/cmd/Cancel", { tok: cat, body: { classId: "soon" } })).j.refused, "TooLateToCancel");
  assert.equal((await req("/api/cmd/CancelLate", { tok: cat, body: { classId: "soon" } })).j.ok, true);
  const r = (await relay()).refunds.at(-1); assert.equal(r.pay, pay); assert.equal(r.amount, 1000);
});
await t("gift cards through checkout: the code reaches the person, and pays", async () => {
  await req("/api/owner/settings", { tok: owner, body: { gift: { on: true, amounts: [2500] } } });
  const g = await req("/api/gift", { tok: ann, body: { amount: 2500, to: "dan@kiln.test", message: "Enjoy" } });
  assert.match(g.j.url, /checkout\.test/); await wait(1500);
  const m = (await relay()).mail.filter((x: any) => x.email === "dan@kiln.test" && /gift card/.test(x.line)).at(-1);
  assert.match(m.fields.code, /^GIFT-/); assert.equal(m.body, "Enjoy");
  const b = await req("/api/pay/Book", { tok: dan, body: { classId: "wheel-2", code: m.fields.code } });
  assert.equal(b.j.free, true, JSON.stringify(b.j));
  assert.equal((await req("/api/owner/codes", { tok: owner })).j.codes.find((c: any) => c.code === m.fields.code).balance, 500);
});
await t("the owner messages a class and refunds everyone on it", async () => {
  const ev = (await req("/api/checkins", { tok: owner })).j.tickets.find((x: any) => x.title === "tiny");
  const before = (await relay()).refunds.length;
  const r = await req("/api/owner/message", { tok: owner, body: { event: `${ev.title}|${ev.at}`, subject: "Tiny is cancelled", body: "Sorry: the kiln broke.", refund: true } });
  assert.equal(r.j.ok, true, JSON.stringify(r.j)); assert.ok(r.j.sent >= 1);
  const lg = await relay(); assert.ok(lg.refunds.length > before, "refunds asked for");
  assert.ok(lg.mail.some((x: any) => x.line === "Tiny is cancelled" && x.body === "Sorry: the kiln broke."));
});
await t("a membership: first payment, renewal, manage page, end", async () => {
  assert.equal((await req("/api/pay/Join", { tok: dan, body: { code: "spring" } })).j.error, "code_not_for_membership");
  await req("/api/pay/Join", { tok: dan, body: {} }); await wait(1500);
  const p = (await relay()).pays.at(-1); assert.equal(p.every, "month"); assert.equal(p.pay, undefined);
  assert.equal((await view("Members", dan))[0]?.credits, 4);
  const sign = (o: any) => { const raw = JSON.stringify({ project: "local-studio", at: Math.floor(Date.now() / 1000), ...o }); return fetch(B + "/api/paid", { method: "POST", headers: { "content-type": "application/json", "x-proof-sig": createHmac("sha256", SECRET).update(raw).digest("hex") }, body: raw }).then((r) => r.json()) as any; };
  const by = (await view("Members", dan))[0].by;
  assert.equal((await sign({ phase: "renew", command: "Join", input: { by }, email: "dan@kiln.test" })).ran, "AddCredits");
  assert.equal((await view("Members", dan))[0]?.credits, 8);
  assert.equal((await req("/api/membership", { tok: dan, body: {} })).j.url, "https://billing.test/portal");
  assert.equal((await sign({ phase: "end", command: "Join", input: { by }, email: "dan@kiln.test" })).ran, "EndMembership");
  assert.equal((await view("Members", dan)).length, 0);
  assert.equal((await req("/api/paid", { body: { project: "local-studio", phase: "end", command: "Join", input: { by } } })).status, 403, "unsigned refused");
});
await t("two-step sign-in on the real server", async () => {
  const s = await req("/auth/2fa/setup", { tok: ann, body: {} }); const secret = (await M.totpSecret(SECRET, "ann@kiln.test", "x")).length && s.j.secret;
  const dec = (x: string) => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0; const out: number[] = []; for (const c of x) { v = (v << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(out); };
  const step = Math.floor(Date.now() / 30000), key = dec(secret);
  const c = await req("/auth/2fa/confirm", { tok: ann, body: { code: await M.totpAt(key, step) } }); assert.equal(c.j.on, true, JSON.stringify(c.j));
  assert.equal((await req("/auth/me", { tok: ann })).j.twoStep, "needed");
  assert.equal((await req("/api/cmd/Wait", { tok: ann, body: { classId: "wheel-3" } })).status, 401);
  assert.equal((await req("/auth/2fa/verify", { tok: ann, body: { code: await M.totpAt(key, step) } })).j.error, "bad_code", "once only");
  const v = await req("/auth/2fa/verify", { tok: ann, body: { code: await M.totpAt(key, step + 1) } }); assert.equal(v.j.ok, true, JSON.stringify(v.j));
  assert.equal((await req("/auth/me", { tok: v.j.token })).j.twoStep, true);
  // The phone app's hand-off to the web page keeps the second step.
  const h = await req("/auth/handoff", { tok: v.j.token, body: {} }); const e = await fetch(B + h.j.path, { redirect: "manual" });
  const webTok = /pf_s=([^;]+)/.exec(e.headers.get("set-cookie") ?? "")?.[1] ?? ""; assert.equal((await req("/auth/me", { tok: webTok })).j.signedIn, true);
});
await t("staff two-step, when the owner asks for it", async () => {
  await req("/api/owner/settings", { tok: owner, body: { twoStepStaff: true } });
  assert.equal((await req("/api/cmd/AddClass", { tok: owner, body: { classId: "x1", name: "x", startsAt: now + 9 * D, seats: 3 } })).j.error, "two_step_required");
  await req("/api/owner/settings", { tok: owner, body: { twoStepStaff: false } });
});
await t("sign in with Apple: a made-up token and a reused or forged one-time value are refused", async () => {
  const n = (await req("/auth/nonce", { body: {} })).j.nonce;
  assert.equal((await req("/auth/apple", { body: { token: "a.b.c", nonce: n } })).j.error, "not_verified");
  assert.equal((await req("/auth/apple", { body: { token: "a.b.c", nonce: n.replace(/.$/, "0") + "x" } })).j.error, "expired");
});
await t("an Apple Wallet pass: asked of Choony's backend for the person's own ticket", async () => {
  let mine: any[] = [];
  for (const tok of [ann, bob, cat, dan]) { mine = (await req("/api/tickets", { tok })).j.tickets ?? []; if (mine.length) break; }
  assert.ok(mine.length, "someone holds a ticket");
  assert.equal((await req("/manifest.json")).j.wallet, true);
  const r = await fetch(`${B}/api/ticket/${mine[0].code}.pkpass?lang=fr`);
  assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "application/vnd.apple.pkpass");
  const p = (await relay()).passes?.at(-1);
  assert.equal(p?.pass?.serial, mine[0].code); assert.equal(p?.pass?.lang, "fr"); assert.match(p?.pass?.url, new RegExp(`/t/${mine[0].code}$`)); assert.ok(p?.project);
  assert.equal((await fetch(`${B}/api/ticket/AAAAAAAAAA.pkpass`)).status, 404, "no pass for a code that is not a ticket");
});
await t("text reminders: a member's number gets the owner's message by text (the add-on is on)", async () => {
  assert.equal((await req("/manifest.json")).j.sms, true);
  let who = "";
  for (const tok of [ann, bob, cat, dan]) if (((await req("/api/tickets", { tok })).j.tickets ?? []).length) { who = tok; break; }
  assert.ok(who, "someone holds a booking");
  assert.equal((await req("/api/sms", { tok: who, body: { phone: "not a number" } })).status, 400);
  assert.equal((await req("/api/sms", { tok: who, body: { phone: "(647) 555-0100" } })).j.phone, "16475550100");
  assert.equal((await req("/api/sms", { tok: who })).j.phone, "16475550100");
  const before = ((await relay()).sms ?? []).length;
  const r = await req("/api/owner/message", { tok: owner, body: { event: "all", subject: "Studio closed Monday", body: "The kiln is being serviced." } });
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  await wait(800);
  const sms = ((await relay()).sms ?? []).slice(before);
  assert.ok(sms.some((x: any) => x.to === "16475550100" && /Studio closed Monday/.test(x.text) && x.kind === "message"), JSON.stringify(sms).slice(0, 300));
  assert.ok(sms.every((x: any) => x.to === "16475550100"), "only people who gave a number");
});
await t("phone notifications (iPhone and Android): tokens for this app only, sent through Choony's backend, dead ones dropped", async () => {
  assert.equal((await req("/manifest.json")).j.nativePush, true);
  let who = "";
  for (const tok of [ann, bob, cat, dan]) if (((await req("/api/tickets", { tok })).j.tickets ?? []).length) { who = tok; break; }
  const good = "a".repeat(64), dead = "b".repeat(64), bundle = (await req("/manifest.json")).j.ui?.iapBundleIds?.[0] ?? "app.choony.kilnclub";
  assert.equal((await req("/api/push", { tok: who, body: { apns: { token: good, bundle: "com.someone.else" } } })).status, 400, "another app's id is refused");
  assert.equal((await req("/api/push", { tok: who, body: { apns: { token: good, bundle } } })).j.ok, true);
  assert.equal((await req("/api/push", { tok: who, body: { apns: { token: dead, bundle } } })).j.devices >= 2, true);
  const fcm = "f".repeat(30) + ":" + "A".repeat(140);
  assert.equal((await req("/api/push", { tok: who, body: { android: { token: fcm, app: "com.someone.else" } } })).status, 400, "another Android app is refused");
  assert.equal((await req("/api/push", { tok: who, body: { android: { token: fcm, app: bundle } } })).j.ok, true);
  const before = ((await relay()).apns ?? []).length;
  await req("/api/owner/message", { tok: owner, body: { event: "all", subject: "Glaze night moved", body: "Now on Thursday." } });
  await wait(800);
  const sent = ((await relay()).apns ?? []).slice(before);
  assert.ok(sent.some((x: any) => x.to?.some((d: any) => d.t === good && d.b === bundle) && x.title === "Glaze night moved"), JSON.stringify(sent).slice(0, 300));
  assert.ok(sent.some((x: any) => x.android?.some((d: any) => d.t === fcm && d.b === bundle)), "the Android phone too");
  const before2 = ((await relay()).apns ?? []).length;
  await req("/api/owner/message", { tok: owner, body: { event: "all", subject: "Again", body: "x" } });
  await wait(800);
  const again = ((await relay()).apns ?? []).slice(before2);
  assert.ok(again.length && again.every((x: any) => !x.to.some((d: any) => d.t === dead)), "the token Apple refused is gone");
});
console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
