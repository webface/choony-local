// The UI gate: ui/app.json may only refer to commands, fields, views and columns the model really has.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { run } from "./gates.mjs";

const ICONS = new Set(["calendar", "users", "box", "tool", "book", "cart", "star", "home", "list", "plus", "chat", "heart", "clock", "shield"]);

export function uiCheck(spec, shape) {
  const p = [];
  if (!spec || typeof spec !== "object") return ["ui/app.json is not a JSON object"];
  const b = spec.brand || {};
  if (!b.name) p.push("brand.name is missing");
  if (b.accent && !/^#[0-9a-fA-F]{6}$/.test(b.accent)) p.push("brand.accent must be a #rrggbb colour");
  // Text people type (or the server fills) must fit real values: the model sometimes shrinks strings so the
  // checker has less to try, and then a real name like "North (1234)" or an upload address is refused.
  const room = (cmdTag, fields, where) => {
    const c = (shape?.commands ?? []).find((x) => x.tag === cmdTag); if (!c) return;
    for (const f of c.fields) {
      if (f.type !== "string" || typeof f.maxLength !== "number") continue;
      const o = (fields || {})[f.name] || {}, need = o.file ? 300 : o.me ? 40 : 30;
      if (f.maxLength < need) p.push(`${where}: ${cmdTag}.${f.name} allows only ${f.maxLength} characters; real ${o.file ? "upload addresses" : o.me ? "signed-in names like \"Maya Lopez (4821)\"" : "values"} need at least ${need}. Do not shorten strings to help the checker (its search is bounded in the test, not by the schema).`);
    }
  };
  for (const sc of spec.screens ?? []) for (const [i, x] of (sc.sections ?? []).entries()) {
    if (x?.type === "form" && typeof x.command === "string") room(x.command, x.fields, `screen ${sc.id} section ${i}`);
    for (const a of x?.actions ?? []) if (typeof a?.command === "string") room(a.command, a.fields, `screen ${sc.id} section ${i} action ${a.command}`);
  }
  const th = b.theme;
  if (th !== undefined) {
    const one = (k, xs) => { if (th[k] !== undefined && !xs.includes(th[k])) p.push(`brand.theme.${k} can be ${xs.map((x) => `"${x}"`).join(", ")}`); };
    if (!th || typeof th !== "object") p.push("brand.theme must be an object");
    else {
      one("look", ["editorial", "bold", "night", "soft", "ledger", "market", "civic", "gallery"]); if (!th.look && Object.keys(th).some((k) => k !== "corners")) p.push("brand.theme.look is required");
      one("base", ["light", "dark"]); one("cards", ["flat", "outlined", "raised", "brutal", "glass", "edge", "photo"]); one("hero", ["photo", "split", "poster", "type", "frame", "band"]);
      one("texture", ["none", "grain", "grid", "dots", "glow"]); one("corners", ["sharp", "soft", "round"]); one("numbers", ["mono", "default"]);
      const fonts = ["serif", "didone", "grotesk", "avenir", "condensed", "din", "rounded", "geometric", "humanist", "mono", "system"]; one("display", fonts); one("body", fonts);
      for (const k of ["accent2", "background"]) if (th[k] !== undefined && !/^#[0-9a-fA-F]{6}$/.test(th[k])) p.push(`brand.theme.${k} must be a #rrggbb colour`);
    }
  }
  if (!Array.isArray(spec.screens) || !spec.screens.length) return [...p, "screens must be a non-empty array"];
  const ids = new Set(spec.screens.map((s) => s.id));
  const cmd = (tag) => shape.commands.find((c) => c.tag === tag);
  const view = (n) => shape.views.find((v) => v.name === n);
  const tplRefs = (s) => [...String(s ?? "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (spec.signIn !== undefined && typeof spec.signIn !== "boolean") p.push("signIn must be true or false");
  let usesMe = false, usesMyRole = false;
  const checkFields = (where, c, fields) => {
    for (const [k, o] of Object.entries(fields || {})) {
      const field = c.fields.find((f) => f.name === k);
      if (!field) p.push(`${where}: ${c.tag} has no field "${k}" (it has ${c.fields.map((f) => f.name).join(", ")})`);
      if (o?.file !== undefined) {
        if (o.file !== true) p.push(`${where}: "file" can only be true`);
        else if (field && field.type !== "string") p.push(`${where}: ${c.tag}.${k} is a file field but is not text (it stores the file's address)`);
      }
      // A seat map: a text field, a map with rows and seats per row, and a list that holds the seats taken.
      if (o?.seatMap !== undefined) {
        const m = o.seatMap, [vn, ln, col] = String(m?.from ?? "").split(".");
        if (field && field.type !== "string") p.push(`${where}: ${c.tag}.${k} has a seat map but is not text (a seat is "C7")`);
        if (!(Array.isArray(m?.rows) ? m.rows.length : Number(m?.rows) >= 1) || !(Number(m?.per) >= 1 && Number(m?.per) <= 60)) p.push(`${where}: "seatMap" needs "rows" (a number up to 24, or the row names) and "per" (seats per row, 1 to 60)`);
        const lv = view(vn), cols = lv?.state?.lists?.[ln];
        if (!lv || !cols) p.push(`${where}: "seatMap.from" must be "<View>.<list>.<seat column>" of a view that lists the seats taken (got "${m?.from ?? ""}")`);
        else {
          if (!cols.some((f) => f.name === col)) p.push(`${where}: ${vn}.${ln} has no column "${col}" for the seat`);
          for (const [lc, fld] of Object.entries(m?.match ?? {})) { if (!cols.some((f) => f.name === lc)) p.push(`${where}: ${vn}.${ln} has no column "${lc}" (seatMap.match)`); if (!c.fields.some((f) => f.name === fld)) p.push(`${where}: ${c.tag} has no field "${fld}" (seatMap.match)`); }
          if (!Object.keys(m?.match ?? {}).length) p.push(`${where}: "seatMap.match" must say which show the seats belong to, for example {"showId": "showId"}`);
        }
      }
      if (o?.normalize !== undefined) {
        if (o.normalize !== true) p.push(`${where}: "normalize" can only be true`);
        else if (field && field.type !== "string") p.push(`${where}: ${c.tag}.${k} is marked "normalize" but is not text`);
        if (o.me || o.file || o.myRole) p.push(`${where}: ${c.tag}.${k} cannot be "normalize" and also "me", "file" or "myRole"`);
      }
      if (o?.now !== undefined) {
        if (o.now !== true) p.push(`${where}: "now" can only be true`);
        else if (field && field.type !== "integer" && field.type !== "number") p.push(`${where}: ${c.tag}.${k} is marked "now" but is not a whole number (the server fills the time in milliseconds)`);
        if (o.me || o.file || o.myRole || o.normalize || o.from) p.push(`${where}: ${c.tag}.${k} cannot be "now" and also "me", "file", "myRole", "normalize" or "from"`);
      }
      if (o?.me !== undefined) {
        usesMe = true;
        if (o.me !== true) p.push(`${where}: "me" can only be true`);
        else if (field && field.type !== "string") p.push(`${where}: ${c.tag}.${k} is marked "me" but is not text (the signed-in person is filled in as text, like "Maya (4821)")`);
        if (o.from) p.push(`${where}: ${c.tag}.${k} cannot be both "me" and "from"`);
      }
      if (o?.myRole !== undefined) {
        usesMyRole = true;
        if (o.myRole !== true) p.push(`${where}: "myRole" can only be true`);
        else if (field && field.type !== "string") p.push(`${where}: ${c.tag}.${k} is marked "myRole" but is not text (the role used is filled in, like "Director")`);
        if (o.me || o.from) p.push(`${where}: ${c.tag}.${k} cannot be "myRole" and also "me" or "from"`);
      }
      if (o?.from) {
        const [vn, list, col] = String(o.from).split("."), v = view(vn);
        if (!v) p.push(`${where}: field ${k} reads from unknown view "${vn}"`);
        else if (!v.state.lists[list]) p.push(`${where}: view ${vn} has no list "${list}"`);
        else if (!v.state.lists[list].some((f) => f.name === col)) p.push(`${where}: ${vn}.${list} has no column "${col}"`);
      }
    }
  };
  spec.screens.forEach((s, si) => {
    const at = `screens[${si}] (${s.id})`;
    if (!s.id || !s.title) p.push(`${at}: id and title are required`);
    if (s.icon && !ICONS.has(s.icon)) p.push(`${at}: icon must be one of ${[...ICONS].join(", ")}`);
    if (!Array.isArray(s.sections) || !s.sections.length) { p.push(`${at}: sections must be a non-empty array`); return; }
    s.sections.forEach((x, xi) => {
      const w = `${at}.sections[${xi}] (${x.type})`;
      if (x.type === "hero") { if (x.cta && !ids.has(x.cta.screen)) p.push(`${w}: cta.screen "${x.cta?.screen}" is not a screen id`); return; }
      if (x.type === "form") { const c = cmd(x.command); if (!c) p.push(`${w}: unknown command "${x.command}" (commands: ${shape.commands.map((c) => c.tag).join(", ")})`); else checkFields(w, c, x.fields); return; }
      if (x.type === "list" || x.type === "stat") {
        const v = view(x.view);
        if (!v) { p.push(`${w}: unknown view "${x.view}" (views: ${shape.views.map((v) => v.name).join(", ") || "none, so add a directory view"})`); return; }
        if (!v.constKey && !x.key) p.push(`${w}: view ${x.view} is keyed per record; give "key", or use a directory view keyed by a constant`);
        const cols = x.list ? v.state.lists[x.list] : null;
        if (x.list && !cols) { p.push(`${w}: view ${x.view} has no list "${x.list}" (lists: ${Object.keys(v.state.lists).join(", ") || "none"})`); return; }
        if (x.type === "stat") {
          if (x.sum && !cols?.some((f) => f.name === x.sum)) p.push(`${w}: no column "${x.sum}" to sum`);
          if (!x.count && !x.sum && !x.field) p.push(`${w}: a stat needs count, sum or field`);
          return;
        }
        if (!cols) { p.push(`${w}: a list needs "list"`); return; }
        const has = (k) => cols.some((f) => f.name === k);
        const it = x.item || {};
        if (!it.title) p.push(`${w}: item.title is required`);
        if (typeof x.title === "string" && /[{}]/.test(x.title)) p.push(`${w}: "title" is the heading over the whole list, plain words (no {column}); put {column} in item.title`);
        if (x.mine !== undefined) { if (!has(x.mine)) p.push(`${w}: "mine" names "${x.mine}", which is not a column of ${x.view}.${x.list}`); if (spec.signIn !== true) p.push(`${w}: "mine" needs "signIn": true`); }
        if (x.layout !== undefined && !["cards", "agenda", "table", "board", "tiles", "feed"].includes(x.layout)) p.push(`${w}: "layout" can be "cards", "agenda", "table", "board", "tiles" or "feed"`);
        if (x.layout === "board" && !has(x.group)) p.push(`${w}: a board needs "group": a column of ${x.view}.${x.list} whose values are the columns (a status) (${cols.map((f) => f.name).join(", ")})`);
        if (x.groups !== undefined && !(Array.isArray(x.groups) && x.groups.every((g) => typeof g === "string"))) p.push(`${w}: "groups" is a list of the group column's values, in order`);
        for (const c of x.columns ?? []) { const v = typeof c === "string" ? c : c?.value; if (typeof v !== "string") { p.push(`${w}: each of "columns" is a column name or {"label","value"}`); continue; } const refs = /\{/.test(v) ? [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]) : [v]; for (const r of refs) if (!has(r)) p.push(`${w}: column "${r}" is not a column of ${x.view}.${x.list}`); }
        for (const m of x.money ?? []) { const f = cols.find((c) => c.name === m); if (!f) p.push(`${w}: "money" names "${m}", which is not a column of ${x.view}.${x.list}`); else if (f.type !== "integer" && f.type !== "number") p.push(`${w}: "money" column "${m}" must hold whole cents`); }
        if (x.amount !== undefined && !has(x.amount)) p.push(`${w}: "amount" is not a column of ${x.view}.${x.list}`);
        if (x.avatar !== undefined && !has(x.avatar)) p.push(`${w}: "avatar" is not a column of ${x.view}.${x.list}`);
        if (x.layout === "agenda" && !has(x.date)) p.push(`${w}: an agenda needs "date": a time column of ${x.view}.${x.list} (${cols.map((f) => f.name).join(", ")})`);
        (x.actions || []).forEach((a, ai) => {
          if (a?.price?.column === undefined) return;
          const col = cols.find((f) => f.name === a.price.column);
          if (!col) p.push(`${w}.actions[${ai}]: price.column "${a.price.column}" is not a column of ${x.view}.${x.list}`);
          else if (col.type !== "integer" && col.type !== "number") p.push(`${w}.actions[${ai}]: price.column "${a.price.column}" must be a whole number of cents`);
          if (!Object.keys(a.fill || {}).length) p.push(`${w}.actions[${ai}]: a per-item price needs "fill" (the item's id), so the server can find the row and its price`);
        });
        for (const tpl of [it.title, it.subtitle, ...(it.meta || [])]) {
          if (tpl == null) continue;
          for (const r of /\{/.test(tpl) ? tplRefs(tpl) : [tpl]) if (!has(r)) p.push(`${w}: item refers to "${r}", which is not a column of ${x.view}.${x.list} (${cols.map((f) => f.name).join(", ")})`);
        }
        (x.actions || []).forEach((a, ai) => {
          const c = cmd(a.command), aw = `${w}.actions[${ai}]`;
          if (!c) { p.push(`${aw}: unknown command "${a.command}"`); return; }
          for (const [k, col] of Object.entries(a.fill || {})) {
            if (!c.fields.some((f) => f.name === k)) p.push(`${aw}: ${c.tag} has no field "${k}"`);
            if (!has(col)) p.push(`${aw}: fill uses "${col}", which is not a column`);
          }
          checkFields(aw, c, a.fields);
        });
        return;
      }
      p.push(`${w}: unknown section type (use hero, list, stat or form)`);
    });
  });
  for (const s of spec.screens ?? []) for (const x of s.sections ?? []) for (const a of [x, ...(x.actions ?? [])]) {
    if (a.email !== undefined && a.email !== "me") p.push(`"email" can only be "me" (in ${a.command ?? x.type})`);
    if (a.email === "me" && spec.signIn !== true) p.push(`"email": "me" needs "signIn": true (the email goes to the signed-in person)`);
    if (a.price !== undefined) {
      const cur = ["cad", "usd"].includes(String(a.price?.currency ?? "cad").toLowerCase());
      const fixed = a.price && Number.isInteger(a.price.amount) && a.price.amount >= 100 && a.price.amount <= 500000;
      const perItem = a.price && typeof a.price.column === "string" && a.price.amount === undefined && a !== x;
      const pc = shape.commands.find((c) => c.tag === a.command), intField = (n) => pc?.fields.some((f) => f.name === n && (f.type === "integer" || f.type === "number"));
      if (a.price?.perDay !== undefined && !(Array.isArray(a.price.perDay) && a.price.perDay.length === 2 && a.price.perDay.every(intField))) p.push(`price.perDay must name two whole-number date fields of ${a.command} (from, to), in milliseconds`);
      if (a.price?.times !== undefined && !intField(a.price.times)) p.push(`price.times must name a whole-number field of ${a.command} (how many)`);
      if (a.price?.iap !== undefined && !(typeof a.price.iap === "string" && /^[a-z0-9]+(\.[a-z0-9_-]+)+$/.test(a.price.iap) && a.price.iap.length <= 100)) p.push(`price.iap of ${a.command} must be a product id such as "credits.ten" (lowercase, dotted), the same one set up in App Store Connect`);
      if (a.price?.perDay !== undefined && a.price?.times !== undefined) p.push(`price can have perDay or times, not both (in ${a.command})`);
      // A priced command that records a date range is a hire by the day: a flat price would let someone book a month for one day's fee.
      { const ints = (pc?.fields ?? []).filter((f) => f.type === "integer" || f.type === "number").map((f) => f.name);
        const start = ints.find((n) => /^(from|start|begin|pickup|checkin|out)/i.test(n)), end = ints.find((n) => /^(to|end|until|due|return|checkout|back)/i.test(n));
        if (start && end && a.price?.perDay === undefined) p.push(`${a.command} records a date range (${start} to ${end}) but is not charged by it: use "perDay": ["${start}", "${end}"] on the price${a.price?.times ? ` instead of "times" (a separate count lets someone book 30 days and pay for 1; drop the ${a.price.times} field)` : " so a longer hire costs more"}`); }
      // A label must not promise a price the action does not charge (a discount written only in words).
      if (fixed && a.price.lookup === undefined && typeof a.label === "string") {
        const said = [...a.label.matchAll(/\$\s?(\d{1,5}(?:[.,]\d{2})?)/g)].map((m) => Math.round(Number(m[1].replace(",", ".")) * 100));
        const other = said.find((c) => c !== a.price.amount);
        if (other !== undefined) p.push(`the label of ${a.command} says $${(other / 100).toFixed(2).replace(/\.00$/, "")} but the price is always $${(a.price.amount / 100).toFixed(2).replace(/\.00$/, "")}: charge it with "lookup" (a price that depends on the person) or take it out of the label`);
      }
      if (a.price?.lookup !== undefined) {
        const lk = a.price.lookup, at = `price.lookup (in ${a.command ?? x.type})`;
        const lv = shape.views.find((v) => v.name === lk?.view), lcols = lv?.state?.lists?.[lk?.list];
        if (!lk || typeof lk !== "object") p.push(`${at} must be {"view","list","match":{"commandField":"listColumn"},"column"}`);
        else if (!lv) p.push(`${at}: "${lk.view}" is not a view (${shape.views.map((v) => v.name).join(", ")})`);
        else if (!lcols) p.push(`${at}: "${lk.list}" is not a list of ${lk.view} (${Object.keys(lv.state?.lists ?? {}).join(", ")})`);
        else {
          const lc = lcols.find((f) => f.name === lk.column);
          if (!lc) p.push(`${at}: "column" "${lk.column}" is not a column of ${lk.view}.${lk.list} (${lcols.map((f) => f.name).join(", ")})`);
          else if (lc.type !== "integer" && lc.type !== "number") p.push(`${at}: "column" "${lk.column}" must be a whole number of cents`);
          if (!lk.match || !Object.keys(lk.match).length) p.push(`${at}: "match" pairs the command's fields with the list's columns, so the server finds the person's row`);
          for (const [f, col] of Object.entries(lk.match ?? {})) {
            if (!pc?.fields.some((x2) => x2.name === f)) p.push(`${at}: ${a.command} has no field "${f}"`);
            if (!lcols.some((x2) => x2.name === col)) p.push(`${at}: "${col}" is not a column of ${lk.view}.${lk.list}`);
          }
        }
        if (!fixed) p.push(`${at}: also give "amount", the price when no row matches (for example the first child's price)`);
        if (a.price.column !== undefined) p.push(`${at}: use "lookup" or "column", not both`);
      }
      if (!cur || !(fixed || perItem)) p.push(`"price" needs "amount" in cents (100 to 500000), or on a list action "column" (the row's price in cents), and "currency" "cad" or "usd" (in ${a.command ?? x.type})`);
    }
    // "cart": true puts a priced list action in a basket (several items, one checkout).
    if (a.cart !== undefined && !(a.cart === true && a.price !== undefined && a !== x)) p.push(`"cart" can only be true, on a priced list action (in ${a.command ?? x.type})`);
    if (a.notify !== undefined && a.notify !== "owner") p.push(`"notify" can only be "owner" (in ${a.command ?? x.type})`);
    if (a.owner !== undefined && a.owner !== true) p.push(`"owner" can only be true (in ${a.command ?? x.type})`);
    if (a.owner === true && spec.signIn !== true) p.push(`"owner": true needs "signIn": true (the person who runs the app signs in to use it)`);
    if (a.owner === true && !a.command && x.type !== "list" && x.type !== "stat") p.push(`"owner": true goes on a form, an action, or a list or stat only the owner may see`);
    if (a === x && x.private !== undefined && (x.private !== true || (x.type !== "list" && x.type !== "stat"))) p.push(`"private": true goes on a list or stat that only signed-in people may see`);
    if (a === x && x.private === true && spec.signIn !== true) p.push(`"private": true needs "signIn": true`);
    if (x.item?.image) { const col = String(x.item.image).replace(/[{}]/g, ""); const v = shape.views.find((v) => v.name === x.view); if (v && x.list && !(v.state.lists[x.list] ?? []).some((f) => f.name === col)) p.push(`item.image "${col}" is not a column of ${x.view}.${x.list}`); }
  }
  // A view shown both privately (owner / private / mine) and to everyone is readable by everyone: the
  // protected list would leak through the public one (found when a public total exposed every balance).
  { const uses = new Map(); for (const s of spec.screens ?? []) for (const x of s.sections ?? []) if ((x.type === "list" || x.type === "stat") && x.view) uses.set(x.view, [...(uses.get(x.view) ?? []), x]);
    for (const [v, xs] of uses) { const prot = xs.filter((x) => x.owner === true || x.private === true || x.role !== undefined); if (prot.length && prot.length < xs.length) p.push(`view ${v} is shown privately ("owner" or "private") by one section but to everyone by another, so the server must treat it as public and the private rows leak: give the public section its own view, or protect it the same way`); } }
  // "mine" must name a column of the list, or the server cannot tell whose rows are whose.
  for (const s of spec.screens ?? []) for (const x of s.sections ?? []) if (x.type === "list" && typeof x.mine === "string") { const v = shape.views.find((y) => y.name === x.view), cols = v?.state.lists[x.list ?? "items"]?.map((f) => f.name) ?? [];
    if (v && !cols.includes(x.mine)) p.push(`list ${x.title ?? x.view} has "mine": "${x.mine}" but ${x.view}.${x.list ?? "items"} has no such column (it has ${cols.join(", ")}): name the column that holds the person`); }
  // A view shown only through "mine" lists is each person's own data: without "private" the server would
  // still hand every row to anyone who asks (tool rental "My holds" was readable signed out).
  { const uses = new Map(); for (const s of spec.screens ?? []) for (const x of s.sections ?? []) if ((x.type === "list" || x.type === "stat") && x.view) uses.set(x.view, [...(uses.get(x.view) ?? []), x]);
    for (const [v, xs] of uses) if (spec.signIn === true && xs.every((x) => x.type === "list" && x.mine) && xs.some((x) => x.private !== true && x.owner !== true && x.role === undefined)) p.push(`view ${v} is only shown as people's own rows ("mine") but is not "private": add "private": true to its lists so the server sends each person only their own rows`); }
  // Roles: named jobs the owner hands to people (Manager, Finance). A form, action or list marked
  // "role" is for those people (and the owner); a field marked "myRole" is filled with the role used.
  { const roleList = (r) => (typeof r === "string" ? [r] : Array.isArray(r) ? r : []);
    const roles = spec.roles;
    if (roles !== undefined) {
      if (!Array.isArray(roles) || !roles.length || roles.some((r) => typeof r !== "string" || !/^[A-Z][A-Za-z ]{1,23}$/.test(r))) p.push(`"roles" must be a list of role names like ["Manager","Finance"] (a capital first letter, letters and spaces, up to 24)`);
      else if (new Set(roles).size !== roles.length) p.push(`"roles" lists a role twice`);
      if (spec.signIn !== true) p.push(`"roles" needs "signIn": true (people sign in so the app knows their role)`);
    }
    const known = new Set(Array.isArray(roles) ? roles : []);
    for (const s of spec.screens ?? []) for (const x of s.sections ?? []) for (const a of [x, ...(x.actions ?? [])]) {
      if (a.role === undefined) continue;
      const rs = roleList(a.role), w = a.command ?? x.type;
      if (!rs.length) p.push(`"role" must be a role name or a list of them (in ${w})`);
      if (!known.size) p.push(`"role" is used in ${w} but there is no top-level "roles" list`);
      for (const r of rs) if (known.size && !known.has(r)) p.push(`"role" "${r}" in ${w} is not in "roles" (${[...known].join(", ")})`);
      if (a.owner === true) p.push(`${w} has both "owner" and "role": use one (the owner can always do what a role can)`);
      if (a === x && !a.command && x.type !== "list" && x.type !== "stat") p.push(`"role" goes on a form, an action, or a list or stat only those roles may see`);
      if (a !== x && x.owner === true) p.push(`${w} is for "role" ${rs.join("/")} but sits in a list only the owner can see: put "role": ${JSON.stringify([...new Set(x.actions.flatMap((y) => roleList(y.role)))])} on the list instead of "owner"`);
    }
    // Each button in a role list names who may press it: inheriting the list's roles let a Manager mark requests paid.
    for (const s of spec.screens ?? []) for (const x of s.sections ?? []) if (x.type === "list" && x.role !== undefined) for (const a of x.actions ?? []) if (a.role === undefined) p.push(`${a.command} sits in a list for ${roleList(x.role).join("/")} but has no "role" of its own: say exactly which roles may do it (for example "role": "Finance")`);
    // A role-gated command must not take the role as typed input: a Manager could claim to be the Director.
    if (known.size) for (const c of shape.commands) {
      const gated = (spec.screens ?? []).some((s) => (s.sections ?? []).some((x) => (x.type === "form" && x.command === c.tag && x.role) || (x.actions ?? []).some((a) => a.command === c.tag && (a.role || x.role))));
      for (const f of c.fields) if (/role|level|tier|capacity/i.test(f.name) && f.type === "string") {
        const marked = (spec.screens ?? []).flatMap((s) => (s.sections ?? []).flatMap((x) => [x, ...(x.actions ?? [])])).filter((a) => a.command === c.tag).every((a) => a.fields?.[f.name]?.myRole === true);
        if (!marked) p.push(`${c.tag}.${f.name} looks like the person's role but is typed in: mark it "fields": {"${f.name}": {"myRole": true}} wherever ${c.tag} is offered, so the server fills it with a role the person really holds${gated ? "" : `, and put "role" on ${c.tag}`}`);
      }
    }
    if (usesMyRole && !known.size) p.push(`fields are marked "myRole" but there is no top-level "roles" list`);
  }
  // What the app does by itself (engine/template/server/more.ts): each reference is checked like the rest.
  const auto = new Set();
  { const listCols = (vn, ln) => shape.views.find((v) => v.name === vn)?.state?.lists?.[ln];
    const intCol = (cols, n) => cols?.some((f) => f.name === n && (f.type === "integer" || f.type === "number"));
    const isCmd = (t) => typeof t === "string" && !!cmd(t);
    const allFilled = (c, names, w) => { const miss = c.fields.map((f) => f.name).filter((n) => !names.includes(n)); if (miss.length) p.push(`${w}: ${c.tag} needs every field filled by the server, but ${miss.join(", ")} ${miss.length > 1 ? "are" : "is"} not in "fill" or "now"`); };
    const nowList = (x) => (Array.isArray(x) ? x : typeof x === "string" ? [x] : []);
    // Tickets: each row of a bookings list is a ticket with a QR code; "event" joins it to what it is for.
    if (spec.tickets !== undefined) {
      const tk = spec.tickets, cols = listCols(tk?.view, tk?.list), w = "tickets";
      if (spec.signIn !== true) p.push(`${w}: tickets need "signIn": true (each belongs to the person who booked)`);
      if (!cols) p.push(`${w}: view/list "${tk?.view}.${tk?.list}" is not a list of a view`);
      else {
        if (!cols.some((x) => x.name === tk.who)) p.push(`${w}: "who" must be the column naming the person who booked`);
        if (!Array.isArray(tk.key) || !tk.key.length || tk.key.some((k) => !cols.some((x) => x.name === k))) p.push(`${w}: "key" lists the columns that make one booking unique (for example ["classId", "by"])`);
        if (tk.count !== undefined && !intCol(cols, tk.count)) p.push(`${w}: "count" must be a whole-number column (how many places)`);
        if (tk.event !== undefined) {
          const ec = listCols(tk.event?.view, tk.event?.list);
          if (!ec) p.push(`${w}: event.view/event.list "${tk.event?.view}.${tk.event?.list}" is not a list of a view`);
          else {
            for (const [bc, ecol] of Object.entries(tk.event.match ?? {})) { if (!cols.some((x) => x.name === bc)) p.push(`${w}: event.match: "${bc}" is not a column of ${tk.view}.${tk.list}`); if (!ec.some((x) => x.name === ecol)) p.push(`${w}: event.match: "${ecol}" is not a column of ${tk.event.view}.${tk.event.list}`); }
            if (!ec.some((x) => x.name === tk.event.title)) p.push(`${w}: event.title must be a column of ${tk.event.view}.${tk.event.list}`);
            if (tk.event.at !== undefined && !intCol(ec, tk.event.at)) p.push(`${w}: event.at must be the event's whole-number time column`);
          }
        }
      }
      const known = new Set(Array.isArray(spec.roles) ? spec.roles : []);
      for (const r of Array.isArray(tk?.checkin) ? tk.checkin : []) if (!known.has(r)) p.push(`${w}: checkin role "${r}" is not in "roles"`);
    }
    if (spec.invite !== undefined) { if (spec.invite !== true) p.push(`"invite" can only be true`); else if (spec.signIn !== true) p.push(`"invite": true needs "signIn": true (only the people the owner invites may sign in)`); }
    if (spec.schedule !== undefined) {
      if (!Array.isArray(spec.schedule) || spec.schedule.length > 10) p.push(`"schedule" must be a list of up to 10 scheduled actions`);
      else for (const [i, s] of spec.schedule.entries()) {
        const w = `schedule[${i}]`, c = cmd(s?.command);
        if (!c) { p.push(`${w}: unknown command "${s?.command}"`); continue; }
        auto.add(c.tag);
        if (!["15min", "hour", "day", undefined].includes(s.every)) p.push(`${w}: "every" is "15min", "hour" or "day"`);
        const nows = nowList(s.now);
        for (const n of nows) if (!c.fields.some((f) => f.name === n && (f.type === "integer" || f.type === "number"))) p.push(`${w}: "now" names ${c.tag}.${n}, which is not a whole-number field`);
        if (s.rows === undefined) { allFilled(c, nows, w); continue; }
        const cols = listCols(s.rows?.view, s.rows?.list);
        if (!cols) { p.push(`${w}: rows.view/rows.list "${s.rows?.view}.${s.rows?.list}" is not a list of a view`); continue; }
        for (const [f, col] of Object.entries(s.rows.fill ?? {})) { if (!c.fields.some((x) => x.name === f)) p.push(`${w}: ${c.tag} has no field "${f}"`); if (!cols.some((x) => x.name === col)) p.push(`${w}: "${col}" is not a column of ${s.rows.view}.${s.rows.list}`); }
        allFilled(c, [...Object.keys(s.rows.fill ?? {}), ...nows], w);
        if (s.rows.due !== undefined && !intCol(cols, s.rows.due?.column)) p.push(`${w}: rows.due.column must be a whole-number time column of ${s.rows.view}.${s.rows.list}`);
      }
    }
    for (const s of spec.screens ?? []) for (const x of s.sections ?? []) for (const a of x.type === "form" ? [x] : (x.actions ?? [])) {
      const c = cmd(a.command), w = a.command ?? x.type;
      if (!c) continue;
      if (a.remind !== undefined) {
        const r = a.remind, cols = listCols(r?.view, r?.list);
        if (spec.signIn !== true) p.push(`${w}: "remind" needs "signIn": true (the reminder goes to the person's email)`);
        if (!cols) p.push(`${w}: remind.view/remind.list "${r?.view}.${r?.list}" is not a list of a view`);
        else {
          if (!r.match || !Object.keys(r.match).length) p.push(`${w}: remind.match pairs ${c.tag}'s fields with the list's columns ({"classId": "classId"}), so the server finds the row`);
          for (const [f, col] of Object.entries(r.match ?? {})) { if (!c.fields.some((x2) => x2.name === f)) p.push(`${w}: remind.match: ${c.tag} has no field "${f}"`); if (!cols.some((x2) => x2.name === col)) p.push(`${w}: remind.match: "${col}" is not a column of ${r.view}.${r.list}`); }
          if (!intCol(cols, r.at)) p.push(`${w}: remind.at must be the list's whole-number time column (when the thing happens)`);
        }
        if (r?.before !== undefined && !(Number.isInteger(r.before) && r.before >= 0 && r.before <= 366 * 86400000)) p.push(`${w}: remind.before is milliseconds before that time (86400000 is a day)`);
      }
      if (a.cancels !== undefined) {
        const of = cmd(a.cancels);
        if (!of) p.push(`${w}: "cancels" names "${a.cancels}", which is not a command`);
        else {
          const nows = (o) => Object.entries(o?.fields ?? {}).filter(([, v]) => v?.now).map(([k]) => k);
          const shared = c.fields.map((f) => f.name).filter((n) => of.fields.some((f) => f.name === n) && !nows(a).includes(n));
          if (!shared.length) p.push(`${w}: "cancels" ${of.tag}, but the two share no field (the thing and the person), so the server cannot tell which ${of.tag} this undoes`);
          if (a.refund !== undefined && a.refund !== true && !(a.refund && typeof a.refund === "object" && ((Number.isInteger(a.refund.keep) && a.refund.keep >= 0) || (Number.isInteger(a.refund.keepPercent) && a.refund.keepPercent >= 1 && a.refund.keepPercent <= 100)))) p.push(`${w}: "refund" is true (all the money back) or {"keep": cents} or {"keepPercent": 1 to 100} (a late-cancel fee kept)`);
          const paid = (spec.screens ?? []).some((s2) => (s2.sections ?? []).some((y) => [y, ...(y.actions ?? [])].some((b) => b.command === of.tag && b.price)));
          if (a.refund !== undefined && !paid) p.push(`${w}: "refund": true, but ${of.tag} has no price, so there is nothing to refund`);
        }
      } else if (a.refund !== undefined) p.push(`${w}: "refund" goes with "cancels" (the paid action this one undoes)`);
      if (a.then !== undefined) {
        const th = a.then, tc = cmd(th?.command), cols = listCols(th?.view, th?.list), tw = `${w}: then`;
        if (!tc) p.push(`${tw}: unknown command "${th?.command}"`);
        if (!cols) p.push(`${tw}: then.view/then.list "${th?.view}.${th?.list}" is not a list of a view`);
        if (tc && cols) {
          auto.add(tc.tag);
          if (!th.match || !Object.keys(th.match).length) p.push(`${tw}: "match" pairs the list's columns with ${c.tag}'s fields ({"classId": "classId"}), so the server picks the first matching row`);
          for (const [col, f] of Object.entries(th.match ?? {})) { if (!cols.some((x2) => x2.name === col)) p.push(`${tw}: match: "${col}" is not a column of ${th.view}.${th.list}`); if (!c.fields.some((x2) => x2.name === f)) p.push(`${tw}: match: ${c.tag} has no field "${f}"`); }
          for (const [f, col] of Object.entries(th.fill ?? {})) { if (!tc.fields.some((x2) => x2.name === f)) p.push(`${tw}: fill: ${tc.tag} has no field "${f}"`); if (!cols.some((x2) => x2.name === col)) p.push(`${tw}: fill: "${col}" is not a column of ${th.view}.${th.list}`); }
          allFilled(tc, [...Object.keys(th.fill ?? {}), ...nowList(th.now)], tw);
          if (th.tell !== undefined && !cols.some((x2) => x2.name === th.tell)) p.push(`${tw}: "tell" must be the column naming the person to email`);
        }
      }
      if (a.repeat !== undefined) {
        const r = a.repeat;
        if (a !== x || a.owner !== true) p.push(`${w}: "repeat" goes on a form only the owner uses ("owner": true)`);
        if (!c.fields.some((f) => f.name === r?.date && (f.type === "integer" || f.type === "number"))) p.push(`${w}: repeat.date must be ${c.tag}'s whole-number date field`);
        if (!c.fields.some((f) => f.name === r?.id && f.type === "string")) p.push(`${w}: repeat.id must be ${c.tag}'s text id field (each copy gets "-2", "-3" added)`);
        if (r?.every !== undefined && r.every !== "week" && r.every !== "day") p.push(`${w}: repeat.every is "week" or "day"`);
      }
      const pr = a.price;
      if (pr?.every !== undefined) {
        if (pr.every !== "month" && pr.every !== "year") p.push(`${w}: price.every is "month" or "year"`);
        if (pr.perDay !== undefined || pr.times !== undefined || pr.column !== undefined || pr.lookup !== undefined || a.cart !== undefined || pr.iap !== undefined) p.push(`${w}: a membership ("every") has one fixed "amount": no perDay, times, column, lookup, cart or iap`);
        if (spec.signIn !== true) p.push(`${w}: a membership needs "signIn": true (it belongs to the person)`);
        for (const k of ["ends", "renews"]) if (pr[k] !== undefined) {
          const e = cmd(pr[k]);
          if (!e) { p.push(`${w}: price.${k} names "${pr[k]}", which is not a command`); continue; }
          auto.add(e.tag);
          const miss = e.fields.map((f) => f.name).filter((n) => !c.fields.some((f) => f.name === n));
          if (miss.length) p.push(`${w}: price.${k} runs ${e.tag} with ${c.tag}'s fields, but ${c.tag} has no ${miss.join(", ")}`);
        }
      } else if (pr && (pr.ends !== undefined || pr.renews !== undefined)) p.push(`${w}: price.ends and price.renews are for a membership ("every": "month" or "year")`);
    }
  }
  // Every command must be reachable from some screen, or the app has parts nobody can use
  // (a list with no way to add to it). A command the server runs by itself counts as reachable.
  const used = new Set(auto);
  for (const s of spec.screens ?? []) for (const x of s.sections ?? []) { if (x.type === "form" && x.command) used.add(x.command); for (const a of x.actions ?? []) if (a.command) used.add(a.command); }
  const missing = shape.commands.map((c) => c.tag).filter((tag) => !used.has(tag));
  if (missing.length) p.push(`these commands are on no screen, so nobody can use them: ${missing.join(", ")}. Give each a form or a list action (for example a screen for the person who runs the app).`);
  if (usesMe && spec.signIn !== true) p.push(`fields are marked "me" but signIn is not true: set "signIn": true at the top of ui/app.json`);
  return [...new Set(p)];
}

// Runs inside the sandbox: reading the model's shape executes its code.
export async function ui(dir) {
  const t = Date.now(), f = join(dir, "ui/app.json");
  if (!existsSync(f)) return { name: "ui", ok: false, ms: 0, summary: "no ui/app.json yet", detail: "Write ui/app.json: the app's screens (see the example)." };
  let spec;
  try { spec = JSON.parse(readFileSync(f, "utf8")); } catch (e) { return { name: "ui", ok: false, ms: Date.now() - t, summary: "ui/app.json is not valid JSON", detail: String(e.message) }; }
  const r = await run(dir, process.execPath, ["server/shape-cli.ts"], { timeoutMs: 60_000 });
  if (r.code !== 0) return { name: "ui", ok: false, ms: Date.now() - t, summary: "could not read the model's shape", detail: r.out.slice(-2000) };
  const problems = uiCheck(spec, JSON.parse(r.out));
  const n = spec.screens?.length ?? 0;
  return { name: "ui", ok: problems.length === 0, ms: Date.now() - t, summary: problems.length ? `${problems.length} problem(s) in the screens` : `${n} screen${n === 1 ? "" : "s"}, every reference checked`, detail: problems.join("\n"), spec: problems.length ? undefined : spec };
}
