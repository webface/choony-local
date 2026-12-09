// Sends commands to a live Proofbox app. Usage: node src/smoke.mjs <url>
const url = process.argv[2];
for (let ok = 0, i = 0; ok < 3 && i < 40; i++) {
  const s = (await fetch(`${url}/manifest.json`).catch(() => ({ status: 0 }))).status;
  ok = s === 200 ? ok + 1 : 0;
  if (ok < 3) await new Promise((r) => setTimeout(r, 1500));
}
const id = "yoga-" + Math.random().toString(36).slice(2, 7);
const send = async (tag, body) => {
  const r = await fetch(`${url}/api/cmd/${tag}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  console.log(`${tag.padEnd(14)} ${JSON.stringify(body).padEnd(48)} -> ${r.status} ${(await r.text()).slice(0, 160)}`);
};
await send("ScheduleClass", { classId: id, seats: 1 });
await send("TakeSeat", { classId: id, by: "maya" });
await send("TakeSeat", { classId: id, by: "leo" });
await send("TakeSeat", { classId: id, by: "maya" });
await send("FreeSeat", { classId: id, by: "maya" });
await send("TakeSeat", { classId: id, by: "leo" });
await send("ScheduleClass", { classId: "bad", seats: 99 });
const race = "race-" + Math.random().toString(36).slice(2, 7);
await send("ScheduleClass", { classId: race, seats: 3 });
const people = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
const res = await Promise.all(people.map((p) => fetch(`${url}/api/cmd/TakeSeat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ classId: race, by: p }) }).then((r) => r.json())));
console.log(`race for 3 seats among 10: ${res.filter((r) => r.ok).length} got a seat, ${res.filter((r) => r.refused === "ClassFull").length} told ClassFull, ${res.filter((r) => !r.ok && !r.refused).length} errors`);
