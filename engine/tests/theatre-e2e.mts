// Reserved seats on the theatre test app's local preview (start it on 8934 with PREVIEW_OWNER=owner@lantern.test,
// the same way as the studio app; see README.md): a seat is had once per show, a seat off the map is refused,
// the taken list carries seat ids only, and a ticket says which seat.
import assert from "node:assert/strict";
const B = process.env.B ?? "http://127.0.0.1:8934";
const tok = async (email: string, name: string) => (await (await fetch(`${B}/auth/code`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, name, code: "ABCDEFGH" }) })).json()).token;
const post = async (t: string, path: string, body: any) => (await fetch(B + path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify(body) })).json();
const get = async (t: string | null, path: string) => (await fetch(B + path, t ? { headers: { authorization: `Bearer ${t}` } } : {})).json();
const owner = await tok("owner@lantern.test", "Owner"), ann = await tok("ann@t.test", "Ann"), ben = await tok("ben@t.test", "Ben");
const id = `s${Date.now().toString(36)}`, id2 = id + "b";
assert.equal((await post(owner, "/api/cmd/AddShow", { showId: id, name: "Hamlet", at: Date.now() + 5 * 86400000 })).ok, true);
assert.equal((await post(owner, "/api/cmd/AddShow", { showId: id2, name: "The Tempest", at: Date.now() + 9 * 86400000 })).ok, true);
assert.equal((await post(ann, "/api/pay/BookSeat", { showId: id, seat: "C4" })).ok, true, "Ann gets C4");
assert.equal((await post(ben, "/api/pay/BookSeat", { showId: id, seat: "C4" })).error, "seat_taken", "Ben cannot have C4 for the same show");
assert.equal((await post(ben, "/api/pay/BookSeat", { showId: id2, seat: "C4" })).ok, true, "C4 for another show is free");
assert.equal((await post(ben, "/api/pay/BookSeat", { showId: id, seat: "A1" })).error, "no_such_seat", "A1 is not on the map");
assert.equal((await post(ben, "/api/pay/BookSeat", { showId: id, seat: "Z9" })).error, "no_such_seat");
const taken = await get(null, `/api/seats?c=BookSeat&f=seat&showId=${id}`);
assert.deepEqual(taken, { ok: true, taken: ["C4"] }, "seat ids only");
const tix = await get(ann, "/api/tickets");
assert.ok(tix.tickets.some((x: any) => x.title === "Hamlet" && x.detail === "C4"), "the ticket names the seat");
assert.equal((await post(ann, "/api/cmd/GiveBack", { showId: id, seat: "C4" })).ok, true);
assert.equal((await post(ben, "/api/pay/BookSeat", { showId: id, seat: "C4" })).ok, true, "a seat given back can be booked again");
console.log("theatre: 9 checks passed");
