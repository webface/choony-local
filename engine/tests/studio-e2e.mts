// End-to-end over HTTP against the studio test app's preview: every feature that runs by itself.
import assert from "node:assert/strict";
import * as M from "../template/server/more.ts";
const B = process.env.BASE ?? "http://localhost:8931";
let passed = 0; const t = async (name: string, f: () => any) => { try { await f(); passed++; console.log("ok  ", name); } catch (e: any) { console.log("FAIL", name, "\n     ", e.message.split("\n").slice(0, 6).join("\n      ")); process.exitCode = 1; } };
const req = async (path: string, o: { tok?: string; body?: any; method?: string } = {}) => {
  const r = await fetch(B + path, { method: o.method ?? (o.body ? "POST" : "GET"), headers: { "content-type": "application/json", ...(o.tok ? { authorization: `Bearer ${o.tok}` } : {}) }, ...(o.body ? { body: JSON.stringify(o.body) } : {}) });
  return { status: r.status, j: await r.json().catch(() => ({})) as any };
};
const signIn = async (email: string, name: string) => { const r = await req("/auth/code", { body: { email, name, code: "ABCDEFGH" } }); return r.j.token as string; };
const H = 3600000, D = 24 * H;
const owner = await signIn("owner@kiln.test", "Owner");
const clock = async () => (await req("/api/owner/clock", { tok: owner, body: { add: 0 } })).j.now as number;
const move = async (ms: number) => (await req("/api/owner/clock", { tok: owner, body: { add: ms } })).j;
const view = async (v: string, tok = owner) => (await req(`/api/view/${v}/all`, { tok })).j.state?.items ?? [];
const mail = async () => (await req("/api/owner/outbox", { tok: owner })).j.mail as any[];
const charges = async () => (await req("/api/charges", { tok: owner })).j.charges as any[];
const b32 = (s: string) => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0; const out: number[] = []; for (const c of s) { v = (v << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(out); };
const t0 = await clock();
let ann = "", bob = "", cat = "", dan = "";

await t("invite-only: a stranger gets no sign-in", async () => {
  const r = await req("/auth/start", { body: { email: "eve@x.test", name: "Eve" } });
  assert.equal(r.status, 403); assert.equal(r.j.error, "not_invited");
  assert.equal((await req("/auth/code", { body: { email: "eve@x.test", name: "Eve", code: "ABCDEFGH" } })).status, 403);
});
await t("the owner invites three people, who are told", async () => {
  const r = await req("/api/owner/invites", { tok: owner, body: { email: "ann@kiln.test, bob@kiln.test cat@kiln.test" } });
  assert.deepEqual(r.j.invited, ["ann@kiln.test", "bob@kiln.test", "cat@kiln.test"]);
  assert.equal((await mail()).filter((m) => /invited/.test(m.line)).length, 3);
  ann = await signIn("ann@kiln.test", "Ann"); bob = await signIn("bob@kiln.test", "Bob"); cat = await signIn("cat@kiln.test", "Cat");
  assert.equal((await req("/auth/me", { tok: ann })).j.signedIn, true);
});
await t("a person removed from the list is out at once", async () => {
  await req("/api/owner/invites", { tok: owner, body: { email: "dan@kiln.test" } });
  dan = await signIn("dan@kiln.test", "Dan");
  await req("/api/owner/invites", { tok: owner, body: { email: "dan@kiln.test", remove: true } });
  assert.equal((await req("/auth/me", { tok: dan })).j.error, "not_invited");
  assert.equal((await req("/api/cmd/Wait", { tok: dan, body: { classId: "x" } })).status, 401);
  await req("/api/owner/invites", { tok: owner, body: { email: "dan@kiln.test", tell: false } });
});
await t("one form makes a weekly series of three classes", async () => {
  const r = await req("/api/cmd/AddClass", { tok: owner, body: { classId: "wheel", name: "Wheel", startsAt: t0 + 3 * D, seats: 6, _repeat: 3 } });
  assert.equal(r.j.ok, true, JSON.stringify(r.j)); assert.equal(r.j.made, 3);
  const rows = await view("Classes");
  assert.deepEqual(rows.map((x: any) => [x.classId, x.startsAt - t0]), [["wheel", 3 * D], ["wheel-2", 10 * D], ["wheel-3", 17 * D]]);
  assert.equal((await req("/api/cmd/AddClass", { tok: owner, body: { classId: "tiny", name: "Tiny", startsAt: t0 + 5 * D, seats: 2 } })).j.ok, true);
});
await t("only the owner may run what the server runs by itself", async () => {
  assert.equal((await req("/api/cmd/EndMembership", { tok: ann, body: { by: "x" } })).status, 403);
  assert.equal((await req("/api/cmd/SeatFromWaitlist", { tok: ann, body: { classId: "tiny", who: "Ann (0000)" } })).status, 403);
});
await t("a booking is paid, and a reminder is set", async () => {
  const r = await req("/api/pay/Book", { tok: ann, body: { classId: "wheel" } });
  assert.equal(r.j.ok, true, JSON.stringify(r.j)); assert.equal(r.j.paid.amount, 2000);
});
await t("discount codes: half off, then free, then used up", async () => {
  assert.equal((await req("/api/owner/codes", { tok: owner, body: { code: "spring", percent: 50 } })).j.ok, true);
  assert.equal((await req("/api/owner/codes", { tok: owner, body: { code: "GIFT", percent: 100, max: 1 } })).j.ok, true);
  assert.equal((await req("/api/pay/Book", { tok: bob, body: { classId: "wheel", code: "nope" } })).j.error, "code_unknown");
  const half = await req("/api/pay/Book", { tok: bob, body: { classId: "wheel", code: "Spring" } });
  assert.equal(half.j.paid.amount, 1000, JSON.stringify(half.j));
  const free = await req("/api/pay/Book", { tok: cat, body: { classId: "wheel", code: "gift" } });
  assert.equal(free.j.paid.amount, 0, JSON.stringify(free.j));
  assert.equal((await req("/api/pay/Book", { tok: cat, body: { classId: "wheel-2", code: "gift" } })).j.error, "code_used_up");
  const codes = (await req("/api/owner/codes", { tok: owner })).j.codes;
  assert.deepEqual(codes.map((c: any) => [c.code, c.used]), [["SPRING", 1], ["GIFT", 1]]);
});
await t("a full class: the waitlist, then a cancel refunds and seats the first person waiting", async () => {
  assert.equal((await req("/api/pay/Book", { tok: ann, body: { classId: "tiny" } })).j.ok, true);
  assert.equal((await req("/api/pay/Book", { tok: bob, body: { classId: "tiny" } })).j.ok, true);
  assert.equal((await req("/api/pay/Book", { tok: cat, body: { classId: "tiny" } })).j.refused, "ClassFull");
  assert.equal((await req("/api/cmd/Wait", { tok: cat, body: { classId: "tiny" } })).j.ok, true);
  const before = (await charges()).filter((c) => c.command === "Book" && /Ann/.test(c.who) && !c.refunded).length;
  const r = await req("/api/cmd/Cancel", { tok: ann, body: { classId: "tiny" } });
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  const annTiny = (await charges()).filter((c) => c.command === "Book" && /Ann/.test(c.who));
  assert.equal(annTiny.filter((c) => c.refunded).length, 1, "exactly one of Ann's payments is refunded");
  assert.equal(annTiny.filter((c) => !c.refunded).length, before - 1);
  const seated = (await view("Bookings")).filter((x: any) => x.classId === "tiny").map((x: any) => x.by.replace(/ \(\d+\)/, "")).sort();
  assert.deepEqual(seated, ["Bob", "Cat"]);
  assert.equal((await view("Waitlist")).length, 0);
  const m = await mail();
  assert.ok(m.some((x) => x.to === "cat@kiln.test" && /seat opened/.test(x.line)), "Cat is told");
  assert.ok(m.some((x) => x.to === "ann@kiln.test" && /refunded/.test(x.line)), "Ann is told");
});
await t("gift cards: the owner turns them on, someone buys one, it pays in parts until spent", async () => {
  assert.equal((await req("/api/gift", { tok: ann })).j.on, false);
  await req("/api/owner/settings", { tok: owner, body: { gift: { on: true, amounts: [2500, 5000] } } });
  assert.deepEqual((await req("/api/gift", { tok: ann })).j.amounts, [2500, 5000]);
  assert.equal((await req("/api/gift", { tok: ann, body: { amount: 999, to: "dan@kiln.test" } })).j.error, "bad_amount");
  assert.equal((await req("/api/gift", { tok: ann, body: { amount: 2500, to: "dan@kiln.test", message: "Happy birthday" } })).j.ok, true);
  const m = (await mail()).filter((x) => x.to === "dan@kiln.test" && /gift card/.test(x.line)).at(-1);
  const code = m.fields.code; assert.match(code, /^GIFT-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  // CA$20 booking from a CA$25 card: free, CA$5 left; the next one costs CA$15.
  for (const id of ["gala", "gala2"]) await req("/api/cmd/AddClass", { tok: owner, body: { classId: id, name: id, startsAt: t0 + 12 * D, seats: 5 } });
  const a1 = await req("/api/pay/Book", { tok: dan, body: { classId: "gala", code } });
  assert.equal(a1.j.paid.amount, 0, JSON.stringify(a1.j));
  assert.equal((await req("/api/owner/codes", { tok: owner })).j.codes.find((c: any) => c.code === code).balance, 500);
  const a2 = await req("/api/pay/Book", { tok: dan, body: { classId: "gala2", code } });
  assert.equal(a2.j.paid?.amount, 1500, JSON.stringify(a2.j));
  assert.equal((await req("/api/owner/codes", { tok: owner })).j.codes.find((c: any) => c.code === code).balance, 0);
  assert.equal((await req("/api/pay/Book", { tok: ann, body: { classId: "gala", code } })).j.error, "code_used_up");
});
await t("notifications: a device subscribes, an email to the person lands in its inbox once", async () => {
  assert.match((await req("/api/push")).j.publicKey, /^B[A-Za-z0-9_-]{80,}$/);
  assert.equal((await req("/api/push", { tok: cat, body: { web: { endpoint: "https://evil.example/x" } } })).j.error, "bad_subscription");
  assert.equal((await req("/api/push", { tok: cat, body: { web: { endpoint: "https://fcm.googleapis.com/fcm/send/test-device" } } })).j.devices, 1);
  await req("/api/owner/invites", { tok: owner, body: { email: "cat@kiln.test" } }); // an email to Cat ("you're invited" again is skipped: already in) — send a real one:
  await req("/api/owner/message", { tok: owner, body: { event: "all", subject: "Studio closed Monday", body: "Back Tuesday." } });
  await new Promise((r) => setTimeout(r, 800));
  const box = (await req("/api/push/inbox", { tok: cat })).j.items;
  assert.ok(box.some((x: any) => x.title === "Studio closed Monday"), JSON.stringify(box));
  assert.equal((await req("/api/push/inbox", { tok: cat })).j.items.length, 0, "shown once");
});
await t("tickets: QR code, calendar file and link; staff admit once; a cancelled booking's ticket is void", async () => {
  const mine = await req("/api/tickets", { tok: bob });
  const tk = mine.j.tickets.find((x: any) => x.title === "Tiny");
  assert.ok(tk && /^[A-Z0-9]{10}$/.test(tk.code), JSON.stringify(mine.j));
  assert.ok(tk.at > 0 && tk.end === tk.at + 120 * 60000);
  const png = Buffer.from(await (await fetch(`${B}/api/ticket/${tk.code}.png`)).arrayBuffer());
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  const ics = await (await fetch(`${B}/api/ticket/${tk.code}.ics`)).text();
  assert.match(ics, /BEGIN:VEVENT[\s\S]*SUMMARY:Tiny[\s\S]*END:VEVENT/);
  const feed = await (await fetch(mine.j.calendar)).text();
  assert.equal((feed.match(/BEGIN:VEVENT/g) ?? []).length, mine.j.tickets.filter((x: any) => x.at).length);
  assert.equal((await req("/api/checkin", { tok: cat, body: { code: tk.code } })).status, 403, "a member cannot check people in");
  const ok = await req("/api/checkin", { tok: owner, body: { code: `${B}/t/${tk.code}` } });
  assert.equal(ok.j.ok, true, JSON.stringify(ok.j)); assert.match(ok.j.who, /^Bob/);
  assert.equal((await req("/api/checkin", { tok: owner, body: { code: tk.code } })).j.error, "already_in");
  assert.equal((await req(`/api/ticket/${tk.code}`)).j.admitted > 0, true);
  // Ann cancelled Tiny: her old ticket code no longer matches a booking.
  const annOld = (await req("/api/checkins", { tok: owner })).j.tickets.filter((x: any) => /^Ann/.test(x.who)).map((x: any) => x.title);
  assert.ok(!annOld.includes("Tiny"), JSON.stringify(annOld));
  assert.equal((await req("/api/checkin", { tok: owner, body: { code: "ABCDEFGHJK" } })).j.error, "not_a_ticket");
  assert.equal((await fetch(`${B}/t/${tk.code}`, { redirect: "manual" })).headers.get("location"), `/?ticket=${tk.code}`);
});
await t("the owner messages everyone booked on a class, and refunds them", async () => {
  const ev = (await req("/api/checkins", { tok: owner })).j.tickets.find((x: any) => x.title === "Wheel" && x.who.startsWith("Bob"));
  const before = (await charges()).filter((c) => c.command === "Book" && c.refunded).length;
  const r = await req("/api/owner/message", { tok: owner, body: { event: `${ev.title}|${ev.at}`, subject: "Wheel class moved", body: "We are in room 2 this week.\nSee you there.", refund: true } });
  assert.equal(r.j.ok, true, JSON.stringify(r.j)); assert.equal(r.j.sent, 3);
  assert.ok(r.j.refunded >= 2, JSON.stringify(r.j)); // Ann and Bob paid for it (Cat's was free with a code)
  assert.equal((await charges()).filter((c) => c.command === "Book" && c.refunded).length, before + r.j.refunded);
  const m = (await mail()).filter((x) => x.line === "Wheel class moved").map((x) => x.to).sort();
  assert.deepEqual(m, ["ann@kiln.test", "bob@kiln.test", "cat@kiln.test"]);
  assert.equal((await req("/api/owner/message", { tok: bob, body: { event: "all", subject: "x", body: "y" } })).status, 403);
});
await t("the time is the server's: a page cannot send an earlier one", async () => {
  // 4 days in: tiny starts at day 5, so a cancel now is within 24 hours.
  await move(4 * D + H);
  const was = (await charges()).filter((c) => /Bob/.test(c.who) && c.refunded).length;
  const r = await req("/api/cmd/Cancel", { tok: bob, body: { classId: "tiny", at: 0 } });
  assert.equal(r.j.refused, "TooLateToCancel", JSON.stringify(r.j));
  assert.equal((await charges()).filter((c) => /Bob/.test(c.who) && c.refunded).length, was, "nothing refunded");
});
await t("a late cancel keeps the fee: half the money back", async () => {
  // Bob's Tiny booking (CA$20) is now inside the last day.
  assert.equal((await req("/api/cmd/Cancel", { tok: bob, body: { classId: "tiny" } })).j.refused, "TooLateToCancel");
  const r = await req("/api/cmd/CancelLate", { tok: bob, body: { classId: "tiny" } });
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  const m = (await mail()).filter((x) => x.to === "bob@kiln.test" && /refunded/.test(x.line)).at(-1);
  assert.equal(m.fields.refunded, "10.00");
  const c: any = (await charges()).filter((x) => /Bob/.test(x.who) && x.refundedAmount === 1000);
  assert.equal(c.length, 1);
});
await t("reminders go out a day before, once, to whoever holds the seat (the waitlisted person too), not to who cancelled", async () => {
  // Moving the clock to day 4 ran the timer: tiny (day 5) was due. The wheel class (day 3) passed with no tick and was dropped.
  const once = (await mail()).filter((x) => /tomorrow/.test(x.line)).map((x) => x.to).sort();
  assert.deepEqual(once, ["bob@kiln.test", "cat@kiln.test"]);
  await req("/api/owner/tick", { tok: owner, body: {} });
  assert.equal((await mail()).filter((x) => /tomorrow/.test(x.line)).length, 2, "sent once");
});
await t("booking closes two hours before the start", async () => {
  await move(D - 3 * H); // tiny starts in 2 hours, at day 5
  const r = await req("/api/cmd/Wait", { tok: dan, body: { classId: "wheel-2" } });
  assert.equal(r.j.refused, "SeatsLeft");
  assert.equal((await req("/api/pay/Book", { tok: dan, body: { classId: "tiny", at: 0 } })).j.refused, "BookingClosed");
});
await t("the timer closes every class that has started, once", async () => {
  const r = await req("/api/owner/tick", { tok: owner, body: {} });
  assert.ok(Array.isArray(r.j.ran));
  const closed = (await view("Classes")).filter((x: any) => x.closed).map((x: any) => x.classId).sort();
  assert.deepEqual(closed, ["wheel"], JSON.stringify(r.j));
  await move(3 * H);
  await req("/api/owner/tick", { tok: owner, body: {} });
  assert.deepEqual((await view("Classes")).filter((x: any) => x.closed).map((x: any) => x.classId).sort(), ["tiny", "wheel"]);
});
await t("a membership: monthly, credits, renewal, end", async () => {
  assert.equal((await req("/api/pay/Join", { tok: dan, body: { code: "spring" } })).j.error, "code_not_for_membership");
  const j = await req("/api/pay/Join", { tok: dan, body: {} });
  assert.equal(j.j.paid.every, "month", JSON.stringify(j.j));
  assert.equal((await view("Members", dan))[0].credits, 4);
  assert.equal((await req("/api/cmd/BookWithCredit", { tok: dan, body: { classId: "wheel-2" } })).j.ok, true);
  assert.equal((await view("Members", dan))[0].credits, 3);
  const id = (await charges()).find((c) => c.command === "Join").id;
  assert.equal((await req("/api/owner/membership", { tok: owner, body: { id, phase: "renew" } })).j.ran, "AddCredits");
  assert.equal((await view("Members", dan))[0].credits, 7);
  assert.equal((await req("/api/membership", { tok: dan, body: {} })).j.ok, true);
  assert.equal((await req("/api/owner/membership", { tok: owner, body: { id, phase: "end" } })).j.ran, "EndMembership");
  assert.equal((await view("Members", dan)).length, 0);
  assert.equal((await req("/api/cmd/BookWithCredit", { tok: dan, body: { classId: "wheel-3" } })).j.refused, "NotMember");
  assert.ok((await mail()).some((x) => x.to === "dan@kiln.test" && /ended/.test(x.line)));
});
await t("two-step sign-in: set up, an old session is out, the code lets back in", async () => {
  const s = await req("/auth/2fa/setup", { tok: ann, body: {} });
  assert.match(s.j.uri, /^otpauth:\/\/totp\//);
  const secret = b32(s.j.secret), now = await clock();
  assert.equal((await req("/auth/2fa/confirm", { tok: ann, body: { code: "000000" } })).j.error, "bad_code");
  const c = await req("/auth/2fa/confirm", { tok: ann, body: { code: await M.totpAt(secret, Math.floor(now / 30000)) } });
  assert.equal(c.j.on, true, JSON.stringify(c.j));
  assert.equal((await req("/auth/me", { tok: ann })).j.twoStep, "needed", "the old session needs the second step");
  assert.equal((await req("/api/cmd/Wait", { tok: ann, body: { classId: "wheel-3" } })).status, 401);
  const fresh = await signIn("ann@kiln.test", "Ann");
  assert.equal((await req("/auth/me", { tok: fresh })).j.twoStep, "needed");
  const same = await req("/auth/2fa/verify", { tok: fresh, body: { code: await M.totpAt(secret, Math.floor(now / 30000)) } });
  assert.equal(same.j.error, "bad_code", "a code is good once");
  const v = await req("/auth/2fa/verify", { tok: fresh, body: { code: await M.totpAt(secret, Math.floor(now / 30000) + 1) } });
  assert.equal(v.j.ok, true, JSON.stringify(v.j));
  const me = await req("/auth/me", { tok: v.j.token });
  assert.equal(me.j.signedIn, true); assert.equal(me.j.twoStep, true);
});
await t("the owner can make staff use two-step", async () => {
  await req("/api/owner/settings", { tok: owner, body: { twoStepStaff: true } });
  const r = await req("/api/cmd/AddClass", { tok: owner, body: { classId: "late", name: "Late", startsAt: t0 + 30 * D, seats: 4 } });
  assert.equal(r.j.error, "two_step_required");
  // A member's own actions are not held up.
  assert.notEqual((await req("/api/cmd/Wait", { tok: bob, body: { classId: "wheel-3" } })).j.error, "two_step_required");
  await req("/api/owner/settings", { tok: owner, body: { twoStepStaff: false } });
  assert.equal((await req("/api/cmd/AddClass", { tok: owner, body: { classId: "late", name: "Late", startsAt: t0 + 30 * D, seats: 4 } })).j.ok, true);
});
await t("sign in with Apple (simulated in the preview): invited only", async () => {
  assert.equal((await req("/auth/apple", { body: { token: "preview:eve@x.test" } })).j.error, "not_invited");
  const r = await req("/auth/apple", { body: { token: "preview:bob@kiln.test", name: "Bob" } });
  assert.equal((await req("/auth/me", { tok: r.j.token })).j.signedIn, true);
});
console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
