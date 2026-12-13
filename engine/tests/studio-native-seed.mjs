// Seeds the studio preview for the native behaviour test: invites, a class next week, Bob's booking, a code.
const B = process.argv[2] ?? "http://127.0.0.1:8933";
const tok = async (email, name) => (await (await fetch(`${B}/auth/code`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, name, code: "ABCDEFGH" }) })).json()).token;
const post = async (t, path, body) => (await fetch(B + path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify(body) })).json();
const owner = await tok("owner@kiln.test", "Owner");
console.log(await post(owner, "/api/owner/invites", { email: "bob@kiln.test cat@kiln.test", tell: false }));
console.log(await post(owner, "/api/cmd/AddClass", { classId: "wheel", name: "Wheel basics", startsAt: Date.now() + 7 * 86400000, seats: 6 }));
console.log(await post(owner, "/api/owner/codes", { code: "HALF", percent: 50 }));
const bob = await tok("bob@kiln.test", "Bob");
console.log(await post(bob, "/api/pay/Book", { classId: "wheel" }));
