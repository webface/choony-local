// Scenario against the live Tool Crib app.
const url = process.argv[2];
const s = Math.random().toString(36).slice(2, 6);
const send = async (tag, body) => {
  const r = await fetch(`${url}/api/cmd/${tag}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  console.log(`${tag.padEnd(13)} ${JSON.stringify(body).slice(0, 70).padEnd(72)} → ${j.ok ? "done" : j.refused ? "REFUSED " + j.refused : "rejected: " + String(j.error).split("\n")[0].slice(0, 70)}`);
};
const now = Date.now();
const maya = `maya-${s}`, tom = `tom-${s}`;
await send("BorrowTool", { toolId: `drill-${s}`, borrower: maya, takenAt: now });
await send("BorrowTool", { toolId: `saw-${s}`, borrower: maya, takenAt: now });
await send("BorrowTool", { toolId: `ladder-${s}`, borrower: maya, takenAt: now });
await send("BorrowTool", { toolId: `drill-${s}`, borrower: tom, takenAt: now });
await send("RenewTool", { toolId: `drill-${s}`, borrower: maya });
await send("RenewTool", { toolId: `drill-${s}`, borrower: maya });
await send("ReturnTool", { toolId: `drill-${s}`, borrower: maya, returnedAt: now, damaged: true });
await send("BorrowTool", { toolId: `drill-${s}`, borrower: tom, takenAt: now });
await send("MarkRepaired", { toolId: `drill-${s}`, fixedBy: "ana", checkedBy: "ana" });
await send("MarkRepaired", { toolId: `drill-${s}`, fixedBy: "ana", checkedBy: "ben" });
await send("BorrowTool", { toolId: `drill-${s}`, borrower: tom, takenAt: now });
