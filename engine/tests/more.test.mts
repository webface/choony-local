import * as M from "../template/server/more.ts";
import assert from "node:assert/strict";
let n = 0; const t = async (name: string, f: () => any) => { await f(); n++; console.log("ok", name); };

await t("TOTP matches RFC 6238 (SHA-1, T=59s, last 6 digits of 94287082)", async () => {
  const secret = new TextEncoder().encode("12345678901234567890");
  assert.equal(await M.totpAt(secret, Math.floor(59 / 30)), "287082");
  assert.equal(await M.totpAt(secret, Math.floor(1111111109 / 30)), "081804");
  assert.equal(await M.totpCheck(secret, "287082", 59000), 1);
  assert.equal(await M.totpCheck(secret, "287082", 59000 + 90000), null); // three steps later: refused
  assert.equal(await M.totpCheck(secret, "28708", 59000), null);
});
await t("base32 of the RFC secret", () => assert.equal(M.base32(new TextEncoder().encode("12345678901234567890")), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"));
await t("TOTP secret differs per person and per setup", async () => {
  const a = await M.totpSecret("s", "a@x.co", "n1"), b = await M.totpSecret("s", "b@x.co", "n1"), c = await M.totpSecret("s", "a@x.co", "n2");
  assert.notDeepEqual(a, b); assert.notDeepEqual(a, c); assert.equal(a.length, 20);
});
await t("codes: percent, fixed, used up, expired, off, unknown", () => {
  const codes: M.Code[] = [{ code: "TEN", percent: 10, used: 0 }, { code: "FIVE", cents: 500, used: 2, max: 2 }, { code: "OLD", percent: 50, used: 0, until: 1000 }, { code: "NO", percent: 5, used: 0, off: true }, { code: "ALL", percent: 100, used: 0 }];
  assert.deepEqual(M.discount(codes, " ten ", 4500), { ok: true, code: "TEN", off: 450 });
  assert.deepEqual(M.discount(codes, "five", 4500), { ok: false, error: "code_used_up" });
  assert.deepEqual(M.discount(codes, "old", 4500, 2000), { ok: false, error: "code_expired" });
  assert.deepEqual(M.discount(codes, "no", 4500), { ok: false, error: "code_unknown" });
  assert.deepEqual(M.discount(codes, "nope", 4500), { ok: false, error: "code_unknown" });
  assert.deepEqual(M.discount(codes, "ALL", 4500), { ok: true, code: "ALL", off: 4500 });
  assert.equal(M.discount(codes, "", 4500), null);
  assert.equal(M.discount([{ code: "BIG", cents: 9000, used: 0 }], "big", 4500)!.ok && (M.discount([{ code: "BIG", cents: 9000, used: 0 }], "big", 4500) as any).off, 4500);
});
await t("new code checks", () => {
  assert.equal(M.newCode({ code: "a" }), "bad_code");
  assert.equal(M.newCode({ code: "SPRING", percent: 10, cents: 100 }), "percent_or_amount");
  assert.equal(M.newCode({ code: "SPRING", percent: 0 }), "bad_percent");
  assert.deepEqual(M.newCode({ code: "spring-24", percent: "15", max: "20" }), { code: "SPRING-24", percent: 15, max: 20, used: 0 });
});
await t("spread keeps the total and every line", () => {
  const cut = M.spread([1000, 2500, 1500], 1000);
  assert.equal(cut.reduce((a, b) => a + b, 0), 4000); assert.ok(cut.every((x) => x >= 0));
  assert.deepEqual(M.spread([500], 500), [0]);
});
await t("repeat makes a weekly series with its own ids, capped", () => {
  const r = { date: "startsAt", id: "sessionId", every: 7 * 86400000, max: 12 };
  const s = M.expandRepeat(r, { sessionId: "tue", startsAt: 1000, seats: 8 }, 3)!;
  assert.deepEqual(s.map((x) => [x.sessionId, x.startsAt, x.seats]), [["tue", 1000, 8], ["tue-2", 1000 + 7 * 86400000, 8], ["tue-3", 1000 + 14 * 86400000, 8]]);
  assert.equal(M.expandRepeat(r, { sessionId: "x", startsAt: 1 }, 13), null);
  assert.equal(M.expandRepeat(r, { sessionId: "x", startsAt: 1 }, 0), null);
});
await t("reminder timing", () => {
  const r = { view: "V", list: "items", match: { classId: "classId" }, at: "startsAt", before: 86400000, line: "x" };
  assert.equal(M.reminderDue({ startsAt: 200000000 }, r, 200000000 - 86400000 - 1), "wait");
  assert.equal(M.reminderDue({ startsAt: 200000000 }, r, 200000000 - 1000), "send");
  assert.equal(M.reminderDue({ startsAt: 200000000 }, r, 200000001), "drop");
  assert.equal(M.reminderDue(undefined, r, 1), "drop");
  assert.deepEqual(M.rowFor([{ classId: "a" }, { classId: "b", startsAt: 5 }], r.match, { classId: "b" }), { classId: "b", startsAt: 5 });
});
await t("spec readers", () => {
  const ui = { signIn: true, invite: true, schedule: [{ command: "CloseDue", every: "15min", now: "now", rows: { view: "Sessions", list: "items", fill: { sessionId: "sessionId" }, due: { column: "startsAt", before: 7200000 } } }, { command: "Bad", every: "minute" }],
    screens: [{ sections: [
      { type: "form", command: "AddSession", owner: true, repeat: { date: "startsAt", id: "sessionId", every: "week" }, fields: { startsAt: {} } },
      { type: "list", view: "Sessions", list: "items", actions: [
        { command: "Book", price: { amount: 2000 }, fields: { by: { me: true }, at: { now: true } }, remind: { view: "Sessions", list: "items", match: { sessionId: "sessionId" }, at: "startsAt", before: 86400000, line: "Tomorrow" } },
        { command: "Cancel", cancels: "Book", refund: true, then: { command: "OfferSpot", view: "Waiting", list: "items", match: { sessionId: "sessionId" }, fill: { sessionId: "sessionId", who: "who" }, tell: "who", line: "A spot opened" } },
        { command: "Join", price: { amount: 4900, every: "month", ends: "EndMembership", renews: "AddCredits" } },
      ] } ] }] };
  assert.equal(M.schedulesOf(ui).length, 1);
  assert.deepEqual([...M.systemCmdsOf(ui)].sort(), ["AddCredits", "CloseDue", "EndMembership", "OfferSpot"]);
  assert.deepEqual(M.nowFieldsOf(ui).get("Book"), ["at"]);
  assert.deepEqual(M.nowFieldsOf(ui).get("CloseDue"), ["now"]);
  assert.deepEqual(M.cancelsOf(ui).get("Cancel"), { of: "Book", refund: true, keep: 0, keepPercent: 0 });
  assert.equal(M.thensOf(ui).get("Cancel")!.tell, "who");
  assert.equal(M.repeatsOf(ui).get("AddSession")!.every, 7 * 86400000);
  assert.equal(M.remindsOf(ui).get("Book")!.before, 86400000);
  assert.equal(M.inviteOnly(ui), true);
  assert.deepEqual(M.sharedFields(["by", "sessionId", "at"], ["sessionId", "by"]), ["by", "sessionId"]);
  assert.deepEqual(M.fieldNamesOf({ schema: { type: "object", properties: { _tag: {}, a: {}, b: {} } } }), ["a", "b"]);
});
await t("nonces: good once-signed, expired, forged", async () => {
  const mac = async (s: string) => (await M.sha256hex("k" + s));
  const n = await M.makeNonce(mac);
  assert.equal(await M.nonceOk(mac, n), true);
  assert.equal(await M.nonceOk(mac, n, Date.now() + 700000), false);
  assert.equal(await M.nonceOk(mac, n.replace(/.$/, (c) => (c === "0" ? "1" : "0"))), false);
});
await t("identity token: checked signature, issuer, audience, expiry and nonce", async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk: any = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1" };
  const b64u = (x: any) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
  const make = async (body: any, kid = "k1") => { const h = b64u({ alg: "RS256", kid }), b = b64u(body); const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${h}.${b}`))).toString("base64url"); return `${h}.${b}.${sig}`; };
  const now = Math.floor(Date.now() / 1000), good = { iss: "https://appleid.apple.com", aud: "app.choony.riverside", exp: now + 600, iat: now, email: "Ann@Example.com", email_verified: "true", nonce: "N1", sub: "s" };
  const o = { issuer: "https://appleid.apple.com", audiences: ["app.choony.riverside"], keys: async () => [jwk], nonce: async (x: string) => x === "N1" };
  assert.deepEqual(await M.verifyIdToken(await make(good), o), { email: "ann@example.com", verified: true, sub: "s" });
  assert.equal(await M.verifyIdToken(await make({ ...good, aud: "app.choony.other" }), o), null);
  assert.equal(await M.verifyIdToken(await make({ ...good, exp: now - 1 }), o), null);
  assert.equal(await M.verifyIdToken(await make({ ...good, iss: "https://evil" }), o), null);
  assert.equal(await M.verifyIdToken(await make({ ...good, nonce: "N2" }), o), null);
  assert.equal(await M.verifyIdToken(await make(good, "k2"), o), null);
  const tok = await make(good); const [h, , sg] = tok.split(".");
  assert.equal(await M.verifyIdToken(`${h}.${b64u({ ...good, email: "eve@x.co" })}.${sg}`, o), null);
});
console.log(`${n} passed`);
await t("late-cancel fees", () => {
  assert.equal(M.refundBack(2000, { of: "B", refund: true, keep: 0, keepPercent: 0 }), 2000);
  assert.equal(M.refundBack(2000, { of: "B", refund: true, keep: 500, keepPercent: 0 }), 1500);
  assert.equal(M.refundBack(2000, { of: "B", refund: true, keep: 0, keepPercent: 50 }), 1000);
  assert.equal(M.refundBack(400, { of: "B", refund: true, keep: 500, keepPercent: 0 }), 0);
  assert.deepEqual(M.cancelsOf({ screens: [{ sections: [{ type: "list", actions: [{ command: "X", cancels: "B", refund: { keepPercent: 25 } }] }] }] }).get("X"), { of: "B", refund: true, keep: 0, keepPercent: 25 });
});
console.log(`${n} passed (with fees)`);
await t("the app's language", () => {
  const ui = (title: string, label: string) => ({ brand: { name: "X" }, screens: [{ title, sections: [{ type: "list", title, actions: [{ label, command: "A" }] }] }] });
  assert.deepEqual(M.appLangs(ui("Classes", "Book your class")), ["en"]);
  assert.deepEqual(M.appLangs(ui("Les cours du mois", "Réserver pour une séance")), ["fr"]);
  assert.deepEqual(M.appLangs(ui("Las clases del mes", "Reservar para una clase")), ["es"]);
  assert.deepEqual(M.appLangs({ lang: "fr-CA", langs: ["en", "es", "de", "fr"] }), ["fr", "en", "es"]);
  assert.deepEqual(M.appLangs({}), ["en"]);
});
console.log(`${n} passed (with language)`);
await t("passkeys: register and sign in (ES256 and RS256), wrong origin, replay, other site", async () => {
  const enc = (x: any): number[] => {
    const head = (mt: number, n: number) => n < 24 ? [mt << 5 | n] : n < 256 ? [mt << 5 | 24, n] : [mt << 5 | 25, n >> 8, n & 255];
    if (typeof x === "number") return x >= 0 ? head(0, x) : head(1, -1 - x);
    if (typeof x === "string") { const b = [...new TextEncoder().encode(x)]; return [...head(3, b.length), ...b]; }
    if (x instanceof Uint8Array) return [...head(2, x.length), ...x];
    if (x instanceof Map) return [...head(5, x.size), ...[...x].flatMap(([k, v]) => [...enc(k), ...enc(v)])];
    throw new Error("enc");
  };
  const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
  const sha = async (s: string | Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof s === "string" ? new TextEncoder().encode(s) : s));
  const toDer = (raw: Uint8Array) => { const part = (v: Uint8Array) => { let i = 0; while (i < 31 && v[i] === 0) i++; let w = [...v.slice(i)]; if (w[0]! & 0x80) w = [0, ...w]; return [2, w.length, ...w]; }; const body = [...part(raw.slice(0, 32)), ...part(raw.slice(32))]; return new Uint8Array([0x30, body.length, ...body]); };
  const rpId = "kiln.choony.app", origin = "https://kiln.choony.app", challenge = "CH1";
  for (const kind of ["ec", "rsa"] as const) {
    const kp: any = await crypto.subtle.generateKey(kind === "ec" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const jwk: any = await crypto.subtle.exportKey("jwk", kp.publicKey), B = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
    const cose = kind === "ec" ? new Map<number, any>([[1, 2], [3, -7], [-1, 1], [-2, B(jwk.x)], [-3, B(jwk.y)]]) : new Map<number, any>([[1, 3], [3, -257], [-1, B(jwk.n)], [-2, B(jwk.e)]]);
    const credId = crypto.getRandomValues(new Uint8Array(20)), rpHash = await sha(rpId);
    const authReg = new Uint8Array([...rpHash, 0x45, 0, 0, 0, 0, ...new Uint8Array(16), 0, credId.length, ...credId, ...enc(cose)]);
    const cdReg = new TextEncoder().encode(JSON.stringify({ type: "webauthn.create", challenge, origin }));
    const att = new Uint8Array(enc(new Map<string, any>([["fmt", "none"], ["attStmt", new Map()], ["authData", authReg]])));
    const reg = { id: b64u(credId), response: { clientDataJSON: b64u(cdReg), attestationObject: b64u(att) } };
    const key = await M.passkeyRegister(reg, { challenge, origins: [origin], rpId });
    assert.ok(key && key.id === b64u(credId), kind + " registers");
    assert.equal(await M.passkeyRegister(reg, { challenge: "OTHER", origins: [origin], rpId }), null);
    assert.equal(await M.passkeyRegister(reg, { challenge, origins: ["https://evil.example"], rpId }), null);
    assert.equal(await M.passkeyRegister(reg, { challenge, origins: [origin], rpId: "other.choony.app" }), null);
    const assertion = async (counter: number, ch = "CH2", o = origin) => {
      const ad = new Uint8Array([...rpHash, 0x05, 0, 0, 0, counter]), cd = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge: ch, origin: o }));
      const data = new Uint8Array([...ad, ...(await sha(cd))]);
      const sig = new Uint8Array(await crypto.subtle.sign(kind === "ec" ? { name: "ECDSA", hash: "SHA-256" } : "RSASSA-PKCS1-v1_5", kp.privateKey, data));
      return { id: key!.id, response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(kind === "ec" ? toDer(sig) : sig) } };
    };
    const ok = await M.passkeyAssert(await assertion(1), key!, { challenge: "CH2", origins: [origin], rpId });
    assert.deepEqual(ok, { counter: 1 }, kind + " signs in");
    assert.equal(await M.passkeyAssert(await assertion(1), { ...key!, counter: 1 }, { challenge: "CH2", origins: [origin], rpId }), null, "counter must move");
    assert.equal(await M.passkeyAssert(await assertion(2, "CH2", "https://evil.example"), key!, { challenge: "CH2", origins: [origin], rpId }), null);
    const tampered = await assertion(3); tampered.response.authenticatorData = b64u(new Uint8Array([...rpHash, 0x05, 0, 0, 0, 9]));
    assert.equal(await M.passkeyAssert(tampered, key!, { challenge: "CH2", origins: [origin], rpId }), null, "tampered data");
  }
  assert.notEqual(await M.passkeyUser("a@x.co"), await M.passkeyUser("b@x.co"));
});
console.log(`${n} passed (with passkeys)`);
await t("reserved seats: the map, what is taken, what is refused", () => {
  const ui = { screens: [{ sections: [{ type: "list", actions: [{ command: "Book", fields: { seat: { seatMap: { rows: 3, per: 4, aisles: [2], missing: ["a1"], from: "Bookings.items.seat", match: { showId: "showId" } } } } }] }] }] };
  const m = M.seatMapsOf(ui).get("Book")![0]!;
  assert.deepEqual(m.rows, ["A", "B", "C"]); assert.equal(m.per, 4); assert.deepEqual(m.aisles, [2]); assert.equal(m.field, "seat");
  assert.equal(M.seatIds(m).length, 11); assert.ok(!M.seatValid(m, "A1")); assert.ok(M.seatValid(m, "c4")); assert.ok(!M.seatValid(m, "D1")); assert.ok(!M.seatValid(m, "A5")); assert.ok(!M.seatValid(m, 7));
  const rows = [{ showId: "s1", seat: "B2" }, { showId: "s2", seat: "B3" }, { showId: "s1", seat: "c4" }];
  assert.deepEqual(M.seatsTaken(m, rows, { showId: "s1" }), ["B2", "C4"]);
  assert.equal(M.seatSpec({ rows: 2, per: 3, from: "bad" }), null);
  assert.deepEqual(M.seatSpec({ rows: ["AA", "BB"], per: 2, from: "V.l.c" })!.rows, ["AA", "BB"]);
});
console.log(`${n} passed (with seats)`);
await t("phone numbers for texts", () => {
  assert.equal(M.cleanPhone("(647) 555-0100"), "16475550100");
  assert.equal(M.cleanPhone("+44 20 7946 0958"), "442079460958");
  assert.equal(M.cleanPhone("+1 100 555 0100"), null);
  assert.equal(M.cleanPhone("call me"), null);
  assert.equal(M.cleanPhone("123"), null);
});
console.log(`${n} passed (with phones)`);
