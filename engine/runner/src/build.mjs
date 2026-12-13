// The builder: a cheap model writes the model and its stories until every gate passes.
// It can only write src/*.ts and test/*.ts and read its own files. Only gates pass gates.
import { readFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chat, BUILD_MODEL } from "./model.mjs";
import { gatesIn } from "./sandboxed.mjs";
import { makeImagery } from "./imagery.mjs";
import { writeAgentFile, readAgentFiles, exampleFiles, exampleFiles2, referenceDocs, SAFE_PATH } from "./workspace.mjs";

const MAX_TURNS = Number(process.env.PROOFBOX_MAX_TURNS ?? 48);
const MAX_COST = Number(process.env.PROOFBOX_MAX_COST ?? 1.0);
// Once green, one bounded try at turning "checked" rules into "proved" ones. A try that does not
// come back green, or proves fewer rules, is thrown away: a build can only gain from it.
const UPGRADE_TURNS = Number(process.env.PROOFBOX_UPGRADE_TURNS ?? 16);
const provedOf = (report) => (report?.rules ?? []).filter((r) => r.standing === "proved").length;
const unprovedOf = (report) => (report?.rules ?? []).filter((r) => r.standing === "checked" && (r.kind === "invariant" || r.kind === "transition" || r.kind === "model invariant"));
let REF = null;

const system = () => `You build software as an @alchemy.run/domain model (Effect 4.1, main-branch API) from rules a person settled in an interview.

Conventions you must follow:
- src/App.model.ts exports \`App\` (Domain.Model). Other src/*.ts files are fine; import them with relative "./X.ts" paths.
- Only aggregates, Domain.Decision (a command that reads and records on several aggregates at once, for a rule across them) and views. No policies, sagas, projections, queries, external systems or middleware.
- Commands carry the id of the instance they are for in their input; aggregates have keyOf.
- Write it so the solver can PROVE every rule for every case, not only check it in short sequences. A rule is proved only when the state of each aggregate it is about holds no list. Shapes that prove:
  1. A thing with a few named parts: fixed fields, never a list. Approvals that need at most two managers and a director are manager1, manager2, director (Schema.String, "" for none), not approvals: Array.
  2. A thing with many of something (bookings in a session, reservations of a stock item, holds on a tool, claims on a potluck): one small aggregate per booking/reservation/hold, and a whole-number counter on the parent (booked, reserved, onHand). The parent's rule is on the counter ("booked <= capacity").
  3. A rule across records (booking takes a seat AND a credit AND makes the booking): a Domain.Decision that reads each record and records on each in one step. Give the decision a "transitions" rule when the brief says what one step must do ("a booking costs exactly one credit").
  4. A record keyed by two things (one booking per member per session): its key comes from an exported helper in the same file, never from joining text in keyOf:
       export function pairKey(a: string, b: string): string { return JSON.stringify([a, b]); }
       keyOf: (c) => ({ session: c.sessionId, booking: pairKey(c.sessionId, c.member), pass: c.member })
     Store both parts in the record (sessionId, member) and have every decision that changes it check them against the command first.
  5. Guard every counter before it goes down (refuse when booked <= 0), and every counter before it goes up past its limit, inside decide: then the rule follows from the step alone.
  6. A rule about one person across many things (at most 3 tools out per member, no two weeks on the same day for one child): give the person an aggregate with a counter or fixed slots, and change it in the same Decision.
  A list may still appear in an aggregate when the brief truly needs an open-ended set read as a whole (no two bookings of a room overlap in time): then give it a maximum (Schema.isMaxLength(n)); its rules will be checked, not proved. Views may hold lists freely: they are for screens.
  Example of a fully proved shape (a different app): Session { capacity, booked } with OpenSession; Booking { Free | Booked { sessionId, member } } with no commands, events: [BookingMade, BookingCancelled]; Pass { credits } with BuyPass; Decision Book(BookWheel) reads { session, booking, pass } and refuses NoSession / AlreadyBooked / Full / NoCredits before recording SeatTaken, BookingMade, CreditUsed; Decision Cancel checks booking.state.sessionId and member match, and booked > 0, before recording SeatFreed, BookingCancelled, CreditReturned. Aggregates a decision records on list those events in "events" (and may have no commands); list the decisions in the model's "decisions".
- Write decide, evolve and invariants so the solver can read them: plain comparisons, arithmetic, object spreads, _tag checks. No string methods (toLowerCase, trim, normalize, split), no regular expressions, no Date. The only helper outside decide is pairKey above. Compare text exactly as given.
- A "sometimes" rule must be reachable within three requests on a fresh app.
- Narrow every number input with Schema checks (whole numbers, a sensible range).
- Every rule with an "always" sentence becomes a named invariant (or transition) on the aggregate it is about, or a model invariant. Name them in PascalCase after the sentence (NeverOverbooked).
- The model has at least one \`sometimes\` rule saying the main thing can actually happen (so a model that refuses everything fails).
- One story file or more in test/*.story.test.ts. Every decision id gets at least one passing story whose name starts with it: it.effect("[d3] ...", ...). Stories use Story.make(App, {}).
- src files may import only "@alchemy.run/domain", "@alchemy.run/domain/<Module>", "effect", "effect/<Module>" and "./X.ts". Tests may also import "@effect/vitest" and "../src/X.ts". No process, globalThis, fetch, timers or I/O.
- test/verify.test.ts and the server/ folder are fixed; never write them.

The app's screens: write ui/app.json (JSON). It is drawn by a fixed renderer, so it can only refer to what the model has; the ui gate checks every reference.
- For every kind of thing people should see listed, add a directory view in src: a Domain.View keyed by a constant (key: Schema.Literal("all"), keyOf: { <Aggregate>: () => "all" as const }) whose state holds an array of rows built in evolve from the events (ctx.source.id is the record's id). Add it to the model's views. Rows hold what a screen shows (ids, names, counts, status, times).
- ui/app.json: { "brand": { "name", "tagline", "accent": "#rrggbb" (the colour that suits the app), "theme": { "look", … } (see Design below), "logo": "what the logo mark should show, no words", "hero": "a photo for the top of the home screen: subject and setting, no people's faces" },
  "screens": [ { "id", "title", "icon" (calendar|users|box|tool|book|cart|star|home|list|plus|chat|heart|clock|shield), "sections": [ ... ] } ] }
- Sections: {"type":"hero","headline","text","cta":{"label","screen"}} · {"type":"list","title","view","list","item":{"title":"{col} text","subtitle":"{col} …","meta":["col"]},"empty","actions":[{"label","command","fill":{"commandField":"rowColumn"},"fields":{"field":{"label","hint"}},"done":"message"}]} · {"type":"form","command","title","submit","done","fields":{"field":{"label","hint","placeholder","from":"View.list.column"}}} · {"type":"stat","view","list","label","count":true | "sum":"column"}.
- A list action only works on a row that already exists. The command that makes the FIRST row of a list (book a stand for an evening, claim a dish, register a child, add a tool) must also be a form section with its own fields, or nobody can start when the list is empty. Example: a BookingList with a "Book this stand" action is not enough: add a form for BookStand with standId and evening.
- Text that must match regardless of capitals or spaces ("Salad" and " salad" are the same dish, an email typed with capitals): never call trim(), toLowerCase() or any string method in the model (the prover cannot read them, and the proof stops). Mark the field "normalize": true in every form and action that has it (for example "fields": {"dish": {"normalize": true}}); the server trims it, collapses inner spaces and lowercases it before the command arrives, so the model compares plain values with ===. Stories pass values already in that form ("salad").
- Sign-in: when the rules are about who someone is (their own booking, their own items, "only the person who booked can cancel"), set "signIn": true at the top of ui/app.json and mark the field that names the person with "me": true in every form and action that has it (for example "fields": {"by": {"me": true}}). People then sign in with an emailed link; the server fills "me" fields with the signed-in person as text like "Maya (4821)", so nobody can act in someone else's name. Keep such fields plain Schema.String in the model; stories still pass names as text.
- "me" names whoever presses the button. When the owner (or a role) acts on someone else's thing (records a member's return, marks a member's order delivered), the field that says whose thing it is must NOT be "me": fill it from the row with "fill" instead, and let the command check the row, not the actor. Only mark "me" the field that must be the actor.
- A price "by the day" or "per item" in the brief is charged with "perDay" or "times" on the price (see below), never as a flat fee and never left unpaid. When the command has from/to dates, charge with "perDay" on those dates: never add a separate days field (someone would book a month and type 1).
- The person who runs the app: a form or action only they may use (schedule a class, add stock, remove someone else's booking, anything a member or customer must not do) gets "owner": true, and needs "signIn": true. Nobody else sees it, and the server refuses it from anyone else. The owner is the person the app is built for; they sign in like everyone else. Put the owner's forms on a screen of their own (titled for them, for example "Manage"). Do NOT model who the owner is: no owner-name constant, no NotOwner rejection, no comparing a field to a fixed name. The server already refuses owner actions from anyone else, and it overwrites every "me" field with the signed-in person's handle (like "Ada (4821)"), so a check against a fixed name such as "owner" refuses the real owner too and the app cannot be run.
- Money is whole cents everywhere: in command fields (name them amountCents, priceCents), in state, in rules and in stories. A limit in the brief converts too: "up to $500" is 50000 and "over $5,000" is 500000 in the code. Write at least one story at each money limit from the brief, using cents ($500 exactly, and $500.01), so a dollars-vs-cents mix-up fails a story.
- Never put an amount paid in a command (paidCents, amountPaid and the like): the person fills it in, so it proves nothing. The server charges the price from the action or the row, once per action, before the command runs.
- Photos and documents: give a form field "file": true (a plain Schema.String in the model; it stores the uploaded file's address). Show it on cards with "item": {"image": "{column}"}.
- Payments: only when a rule from the interview states an amount (for example "a seat costs $15"), give that form or action "price": {"amount": cents, "currency": "cad"} and a "label", using exactly that amount. Never choose a price yourself: with no stated amount, the action is free. A priced command must never quietly accept a request that changes nothing (someone already booked booking again): refuse it with a rejection, so nobody pays for nothing. The person pays on a Stripe page first; the command runs only once paid, and if a rule refuses it then, the payment is refunded. The owner switches payouts on in Choony. A shop (several things for sale, people buy more than one): put "cart": true on the priced "Buy" action of the products list, with "price": {"column": "<price column>", "times": "<quantity field>", "currency": ...} and "fill" for the product id. The page then shows "Add to basket" and one checkout for everything. Keep stock as a whole number on the product; the buy command takes a quantity (1 to 100), refuses with a rejection (for example SoldOut) when the quantity is more than what is left, and records the stock going down, so two buyers can never take the last one. Each item refused at checkout is refunded on its own. Give the owner what running a shop needs: owner-only commands to add a product, change its price, and restock it (each shown as a form or a list action marked "owner": true); orders, refunds and data export are already in every app's Back office.
- In-app purchases: when a priced action sells something used inside the app itself (credits spent in the app, premium content or features, a digital membership that unlocks screens), also put "iap": "<lowercase.product.id>" on its "price" (for example "iap": "credits.ten"). The native iPhone and Mac app then sells it through Apple's in-app purchase, as App Store guideline 3.1.1 requires; the web keeps Stripe. Never add "iap" to physical goods or to services used outside the app (bookings, rentals, class passes, tickets, food, items to collect or ship): guideline 3.1.3(e) requires card payment for those.
- Email: on a form or action, "email": "me" sends the signed-in person a confirmation (needs signIn), "notify": "owner" emails the person who runs the app; "emailLine" is the one-line subject (else "done"). Use them when the brief asks for confirmations or alerts.
- Time: the model never reads a clock. When a rule depends on when something is done (bookings close two hours before the start, cancelling is free until a day before, an offer expires), give the command a whole-number field (for example "at") and mark it "now": true in every form and action that has it. The server fills it with the time in milliseconds, so nobody can send an earlier time, and the prover checks the rule for every time. Stories pass times as numbers.
- Things the app does by itself, at the top of ui/app.json: "schedule": [{"command": "CloseStarted", "every": "15min"|"hour"|"day", "now": "<time field>", "rows": {"view", "list", "fill": {"<command field>": "<column>"}, "due": {"column": "<time column>", "before": ms}}}]. Without "rows" the command runs once each period; with "rows" it runs for each row (once per row when "due" is given, as soon as the row's time minus "before" has come). Use it for closing bookings at a time, expiring offers or holds, ending things that ran out. Every field of a scheduled command must come from "fill" or "now". The command is refused from anyone but the owner, so its model needs no extra check; it must refuse what is not due yet (it may run early from the owner).
- Reminders: on the form or action that books something, "remind": {"view", "list", "match": {"<command field>": "<column>"}, "at": "<time column>", "before": 86400000, "line": "Your class is tomorrow"} emails the person who acted that long before the row's time (needs signIn). Use it when the brief asks for reminders.
- Cancelling: an action that undoes an earlier one says so with "cancels": "<the booking command>"; add "refund": true when the brief says the money comes back. The server then refunds that person's payment for the same thing (matched on the fields the two commands share, other than "now" fields). A cutoff ("no refund within 24 hours") is a rule in the model on a "now" field: refuse the late cancel with its own rejection, or give a second action for a late cancel that frees the spot and keeps the money (no "refund") or keeps a fee ("refund": {"keep": 1000} for $10, or {"keepPercent": 50}). The model must then refuse the early cancel inside the cutoff and the late one outside it, so the right one runs.
- Follow-ups (waitlists): "then": {"command": "<next command>", "view", "list", "match": {"<column>": "<this command's field>"}, "fill": {"<next command field>": "<column>"}, "tell": "<column naming the person>", "line": "A spot opened for you"} runs the next command for the first matching row of that list after this action goes through, and emails the person the row names. Use it when a freed spot goes to the first person waiting: a WaitSpot record per person per thing (pairKey), a Waitlist view in order of joining, and a command that seats them (checking they are waiting and a spot is free). When the spot is paid for, seat nobody for free: offer it instead (a hold for that person with an expiry time, closed by a scheduled command) and let them pay to take it.
- Repeating: an owner's form that adds a dated thing may carry "repeat": {"date": "<whole-number date field>", "id": "<text id field>", "every": "week"|"day", "max": 12}. The owner then fills it once and picks how many weeks; each copy gets the date moved on and the id with "-2", "-3" added.
- Memberships: a price with "every": "month" or "year" charges until the person cancels (they manage it from the app); "ends": "<command>" runs when it stops and "renews": "<command>" at each renewal, with the same fields as the paid command (for example Join {by} with EndMembership {by} and AddCredits {by}). Model the member as a record keyed by the person (Out | Active {credits}). Class packs are a one-time price on a command that adds credits; a booking that spends a credit is a Decision across the member and the class.
- Invite-only: when the brief says only certain people may use the app (a club's members, a private group), set "invite": true with "signIn": true. The owner adds people's emails in the app; nobody else can sign in.
- Tickets: when people book a place at something (a class, an event, a session, a table), add "tickets": {"view": "<bookings view>", "list", "who": "<column naming the person>", "key": ["<the thing's id column>", "<the person column>"], "count"?: "<places column>", "event": {"view": "<the things' view>", "list", "match": {"<booking column>": "<thing column>"}, "title": "<name column>", "at": "<start time column>", "minutes": 90}, "checkin"?: ["<role>"]}. Each booking row then has a QR code ticket, an "Add to calendar" file and a calendar link; the owner (and those roles) check people in at the door. A cancelled booking's ticket stops working by itself.
- Group bookings: when one person books several places, give the command a whole-number places field, charge with "times" on it, take that many places in the model, and name the column in tickets "count".
- Reserved seats: when people choose where they sit (a theatre, a cinema, a dinner with a seating plan), give the booking command a text "seat" field with "seatMap": {"rows": 8, "per": 12, "aisles": [6], "missing": ["A1"], "from": "<View>.<list>.<seat column>", "match": {"<column of that list>": "<this command's field>"}} (rows: how many, or their names; aisles after those seat numbers; missing: seats that do not exist). The page draws the map; the server refuses a seat off the map or already taken for that show. Still model one person per seat (an aggregate keyed by show and seat), list the seats taken in a view with the show's id and the seat, and put the seat column in "tickets" "key" so the ticket names it.
- Passkeys (Face ID, Touch ID, a security key) are part of every app with sign-in, like discount codes, two-step sign-in and sign-in with Apple or Google: do not model any of them.
- Discount codes are part of every app with prices: do not model them.
- Dates and times: people pick them from a date picker, so never write a hint or placeholder about formats (no "epoch milliseconds", no "ISO", no example numbers). A hint says what the date means ("When the class begins").
- Words a stranger understands: the brand name says what the place is ("Riverside Pottery Studio", "Elm Street Tool Library"), never an in-joke or a trade term that needs explaining ("Eight Wheels"). The home headline says what a visitor can do there ("Book a pottery class"). Buttons and labels use everyday words for the thing ("seat", "class", "tool"), not the insider's word for it.
- A person's own things: a list with "mine": "<column>" shows only the rows whose column is the signed-in person (needs signIn; the column is the one you fill from a "me" field). Use it for "My bookings", "My orders", "What I borrowed". "mine" alone is a filter on screen (fine for public data such as "My listings"). To make rows truly private (balances, orders, requests), add "private": true to every list that shows that view, all with "mine": the server then sends each person only their own rows, and the owner sees all.
- Who may read a list: by default everyone, even signed out. "owner": true on a list or stat shows it only to the owner and the server refuses it to anyone else (use it for every-person lists like "All bookings", "All accounts", "Audit log"); "private": true shows it only to signed-in people. A view is protected only when every list and stat that shows it is protected the same way, so give owner-only and public data separate views.
- Roles: when the brief names jobs that different staff do (a manager approves, finance pays, a driver delivers), list them at the top of ui/app.json as "roles": ["Manager","Finance"] (capitalised names) with "signIn": true. The owner assigns people to roles in the app's Team screen; nobody can give themselves a role. Put "role": "Manager" (or a list, "role": ["Manager","Director"]) on each form, action, list or stat only those people may use or see: the server refuses everyone else, and the owner can always do it too. A command field the rules check against the actor's role (for example who approved at which level) gets "myRole": true: the server fills it with the role the person holds, so nobody can claim to be a Director. Do not use "owner" and "role" on the same thing. A list everyone in a role works from ("All requests") gets "role"; members still see their own rows through a separate "private" + "mine" list. Never let the person choose their own role in a form field.
- A price per day or per item: add "perDay": ["<from field>", "<to field>"] (two whole-number date fields of the command, in milliseconds) or "times": "<count field>" to the "price". The server charges price × whole days (1 to 366) or × the count (1 to 100), read from the same fields the command records; the page shows the total. The command should still refuse days < 1 or a count < 1.
- Design: this app must look like it was made for its people, not like a template. Give "brand" a "theme" and choose like an art director:
  "theme": { "look": editorial | bold | night | soft | ledger | market | civic | gallery, then optional overrides: "base": light|dark, "hero": photo|split|poster|type|frame|band, "cards": flat|outlined|raised|brutal|glass|edge|photo, "texture": none|grain|grid|dots|glow, "corners": sharp|soft|round, "display" and "body": serif|didone|grotesk|avenir|condensed|din|rounded|geometric|humanist|mono|system, "numbers": mono, "accent2": "#rrggbb", "background": "#rrggbb" }.
  The looks: editorial = magazine (serif headlines, paper, hairlines; a bookshop, a neighbourhood paper, a supper club) · bold = poster (huge condensed capitals, hard black borders, a colour slab; a sports camp, a market stall, a youth club) · night = dark with glowing accent (a music venue, a gaming night, a crypto-like wallet that should feel premium) · soft = rounded and friendly (kids, care, community help) · ledger = money and records (tabular numbers, grid paper; a co-op wallet, approvals, inventory) · market = photo-first shop (things to buy or borrow) · civic = clear public service (a food bank, a clinic, a city program) · gallery = quiet luxury (a studio, a florist, a salon).
  Pick the look from who uses the app and how it should feel, then override one or two things so it is yours (a ledger with "base": "dark", a soft look with "hero": "poster", an editorial look with "display": "didone"). Pick an accent that is not the obvious one (not plain blue for everything): a food bank might be tomato red, a wallet a deep emerald on dark, a pottery studio terracotta.
- Lists can be laid out to suit the data ("layout"):
  "table" = rows and columns ("columns": ["col", {"label": "Paid out", "value": "col"}]) for money movements, balances, stock levels, records to scan; add "money": ["col"] for columns in cents (shown as currency) and "signed": true when negatives mean money out.
  "board" = one column per status ("group": "<status column>", optional "groups": ["Submitted", "Approved", "Paid"] in order) for anything that moves through steps: requests, orders, tickets, jobs.
  "tiles" = big image-led tiles for things people pick by eye: items for sale, tools, rooms, dishes.
  "feed" = a compact activity stream ("amount": "<column>", "avatar": "<column>", "signed": true) for history, transfers, messages, check-ins.
  "agenda" with "date": "<time column>" groups rows under day headings (timetables, appointments, events). "cards" is the default; use it only when nothing above fits better.
  Use at least two different layouts across the app when it has two or more lists. "money" also works on cards, tables and feeds.
- A view row for a record that may already exist must be updated (add to its numbers), never replaced: when stock arrives in a warehouse that already holds some, the row's onHand grows by the amount. A replaced row shows people wrong numbers, and the checker does not look at views.
- Never shorten strings or shrink number ranges to make the checker faster: text people type or the server fills (names like "Maya Lopez (4821)", item names, ids) needs room for real values (at least 40 characters; uploads 300). The checker's search is already bounded by the test.
- A request for more than is available is refused with a rejection, never trimmed to what is left: moving 500 when 10 are free refuses; it does not quietly move 10.
- Never show an id or a raw number of cents to people: leave id columns out of "meta", and write a price column as plain {price} (the page shows it as money).
- A price per item (shops, ticket tiers, rentals): the row holds the price in cents in a column, and the action says "price": {"column": "<that column>", "currency": "cad"} instead of an amount. The owner sets each item's price when adding it; the person pays that item's price. The command must carry the item's id through "fill" so the server can find the row.
- A price that depends on who is paying or what they already have (a second sibling at half price, a member rate, a cheaper repeat booking): keep a view with one row per person (or family) per thing, holding the price they pay next in cents (for example nextPrice: 18000 until the family has a child in that week, then 9000), and give the action "price": {"amount": <the ordinary price>, "currency": "cad", "lookup": {"view": "<that view>", "list": "<its list>", "match": {"<command field>": "<list column>", ...}, "column": "nextPrice"}}. The server finds the row whose columns equal the request's fields (a "me" field is the signed-in person) and charges its column; with no row it charges "amount". The column is the price of the NEXT purchase, worked out from the count after the event (a family with one child this week: nextPrice is already the sibling price), and a story must check that row after the first and second purchase. Never write a discount only in a label: whatever a label promises, the price must charge.
- Two or three screens: a home screen (hero, stats, the main list with its actions) and screens for the forms people use. Write the words for the people who will use the app, in the brief's language. Use "from" so people pick existing records instead of typing ids.

Work in this order: stories first, then the model and its directory views, then ui/app.json, then call check (purity, types, stories and the ui), fix until it passes, then call prove, fix until it passes. Never weaken, skip or delete a story or a rule to make a gate pass. Write whole files. Be brief in text; act with tools.

The library reference:
${REF ??= referenceDocs()}

A complete working example (a different app):
${Object.entries(exampleFiles()).map(([p, c]) => `--- ${p}\n${c}`).join("\n")}

A second complete working example (a different app again): paid bookings with an owner side, cover photos, a rule across one person's bookings (a counter changed by a Decision), one record per seat keyed with pairKey, a list of the person's own things, and a by-day timetable. Every rule in it is proved. Follow its shapes for anything similar; do not copy its names or rules.
${Object.entries(exampleFiles2()).map(([p, c]) => `--- ${p}\n${c}`).join("\n")}`;

const TOOLS = [
  { name: "write_file", description: "Write a whole file: src/<Name>.ts, test/<Name>.story.test.ts or ui/app.json", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } },
  { name: "read_file", description: "Read one of your own files", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "check", description: "Run the purity, type, story and ui gates (fast)", parameters: { type: "object", properties: {} } },
  { name: "prove", description: "Run the proof: the solver tries to prove each rule for every case; the rest are checked in every sequence of up to 3 requests (about a minute or two)", parameters: { type: "object", properties: {} } },
].map((f) => ({ type: "function", function: f }));

// The lock with one rule taken out: the rule a question is about is the one allowed to change.
function lockWithout(lock, ruleName) {
  try {
    const j = JSON.parse(lock), short = String(ruleName).split(".").pop();
    for (const group of Object.values(j.rules ?? {})) for (const name of Object.keys(group)) if (name === ruleName || name.split(".").pop() === short) delete group[name];
    return JSON.stringify(j);
  } catch { return undefined; }
}

export function spec(brief, decisions) {
  const line = (d) => `${d.id} [${d.branch}] ${d.question}\n  answer: ${d.answer}\n  story: ${d.story ?? ""}${d.always ? `\n  always: ${d.always}` : ""}${d.refusal ? `\n  refusal: ${d.refusal}` : ""}`;
  const rules = decisions.filter((d) => d.kind !== "setup"), setup = decisions.filter((d) => d.kind === "setup");
  return `Brief: ${brief}\n\nRules from the interview (each needs a passing story named with its id):\n` + rules.map(line).join("\n")
    + (setup.length ? `\n\nSettled about the app around the rules. Do NOT model these or write stories for them: meet them in ui/app.json ("signIn", "me", "owner": true on the owner's forms and actions, "file", "email", "notify", item.image):\n` + setup.map(line).join("\n") : "");
}

// lock: the rules as they stood when the checker raised its question. A follow-up build must
// keep every one of them at least as strong (only the rule the question was about may change).
export async function build({ dir, brief, decisions, emit, signal, followUp, lock, model, imagery = true, maxTurns }) {
  // Stories are owed for business rules; setup answers (who signs in, who runs it, what a card shows) are met by ui/app.json.
  const ids = decisions.filter((d) => d.kind !== "setup").map((d) => d.id);
  const state = { pure: null, types: null, stories: null, ui: null, proof: null };
  const allGreen = () => !!(state.pure?.ok && state.types?.ok && state.stories?.ok && state.ui?.ok && state.proof?.ok);
  let cost = 0, turns = 0, proveFails = 0, upgrade = null;
  const messages = [{ role: "system", content: system() }, { role: "user", content: spec(brief, decisions) + (followUp ? `\n\n${followUp}` : "") }];
  if (followUp) messages[1].content += `\n\nYour current files:\n${Object.entries(readAgentFiles(dir)).map(([p, c]) => `--- ${p}\n${c}`).join("\n")}`;

  const gate = (r) => { state[r.name] = r; emit({ type: "gate", name: r.name, ok: r.ok, ms: r.ms, summary: r.summary, detail: r.detail?.slice(0, 4000), tests: r.tests, report: r.report && { rules: r.report.rules, runs: r.report.runs, ms: r.report.ms, undone: r.report.undone, explored: r.report.explored }, spec: r.spec }); return r; };
  // Every gate runs in a throwaway container with no network and no secrets; nothing here executes the model's code.
  const runCheck = async () => {
    emit({ type: "gate-start", names: ["pure", "types", "stories", "ui"] });
    const res = (await gatesIn(readAgentFiles(dir), ids, ["pure", "types", "stories", "ui"])).map(gate);
    return { ok: res.every((g) => g.ok), text: res.map((g) => `${g.name}: ${g.ok ? "PASS" : "FAIL"} ${g.summary}${g.ok ? "" : "\n" + g.detail}`).join("\n\n") };
  };

  const checksPass = () => !!(state.pure?.ok && state.types?.ok && state.stories?.ok && state.ui?.ok);
  async function runProve() {
    const c = checksPass() ? { ok: true } : await runCheck();
    if (!c.ok) return "check must pass before prove:\n" + c.text;
    emit({ type: "gate-start", names: ["proof"] });
    const [r] = (await gatesIn(readAgentFiles(dir), ids, ["proof"], { lock: followUp ? lock : undefined })).map(gate);
    if (!r.ok) proveFails++;
    return `proof: ${r.ok ? "PASS" : "FAIL"} ${r.summary}\n${r.detail}`;
  }

  async function tool(name, args) {
    if (name === "write_file") {
      try { writeAgentFile(dir, args.path, args.content ?? ""); } catch (e) { return String(e.message); }
      for (const k of Object.keys(state)) state[k] = null;
      emit({ type: "file", path: args.path, content: args.content });
      return "written";
    }
    if (name === "read_file") {
      if (!SAFE_PATH.test(args.path ?? "")) return "refused: only your own src/*.ts, test/*.ts and ui/app.json";
      return existsSync(join(dir, args.path)) ? readFileSync(join(dir, args.path), "utf8") : "no such file";
    }
    // A checker that could not run (a dropped call to its container) is not a failed gate:
    // say so and let the model ask again, instead of ending the build.
    if (name === "check") { try { return (await runCheck()).text; } catch (e) { return `the checker could not run (${e.message}); call check again`; } }
    if (name === "prove") { try { return await runProve(); } catch (e) { return `the prover could not run (${e.message}); call prove again`; } }
    return "unknown tool";
  }

  for (; turns < (maxTurns ?? MAX_TURNS); turns++) {
    if (signal?.aborted) return { status: "cancelled", cost, turns };
    if (cost > MAX_COST) return { status: "over-budget", cost, turns };
    const { message, cost: c } = await chat(messages, { tools: TOOLS, signal, model: model ?? BUILD_MODEL, purpose: "build" });
    cost += c;
    messages.push({ role: "assistant", content: message.content ?? "", tool_calls: message.tool_calls });
    if (message.content?.trim()) emit({ type: "say", text: message.content.trim().slice(0, 400) });
    emit({ type: "turn", turn: turns + 1, cost });
    if (!message.tool_calls?.length) {
      if (allGreen()) break;
      messages.push({ role: "user", content: "Every gate must pass after your last write: call check, then prove." });
      continue;
    }
    for (const call of message.tool_calls) {
      let args = {};
      try { args = JSON.parse(call.function.arguments || "{}"); } catch {}
      emit({ type: "tool", name: call.function.name, path: args.path });
      const out = await tool(call.function.name, args);
      messages.push({ role: "tool", tool_call_id: call.id, content: String(out).slice(0, 12000) });
    }
    // Every check passed and nothing has been written since: run the proof now rather than
    // spending a model turn (and possibly the last one) asking for it.
    if (checksPass() && !state.proof) {
      let out; try { out = await runProve(); } catch (e) { out = `the prover could not run (${e.message}); call prove again`; }
      messages.push({ role: "user", content: `Every check passed, so the proof ran:\n${String(out).slice(0, 12000)}` });
    }
    if (allGreen()) {
      const open = unprovedOf(state.proof.report);
      if (!upgrade && open.length && process.env.PROOFBOX_UPGRADE !== "0") {
        upgrade = { files: readAgentFiles(dir), state: { ...state }, proved: provedOf(state.proof.report), until: turns + 1 + UPGRADE_TURNS };
        const why = String(state.proof.report?.text ?? "").split("\n").filter((l) => /not proved for|tried with up to/.test(l)).slice(0, 12).map((l) => l.trim());
        emit({ type: "thinking", what: `green; now trying to prove the ${open.length} rule${open.length > 1 ? "s" : ""} that are only checked` });
        messages.push({ role: "user", content: `Every gate passes. ${provedOf(state.proof.report)} rules are proved for every case; these ${open.length} are only checked in short sequences:\n${open.map((r) => `- ${r.name}`).join("\n")}\nWhat the prover said:\n${[...new Set(why)].join("\n") || "(no reason given: the usual cause is a list in the state of an aggregate the rule or a decision reads)"}\n\nReshape the model so they are proved, following "Shapes that prove" (no list in an aggregate's state: fixed fields, or one small aggregate per thing with a counter on the parent; a Decision for a rule across records; pairKey for two-part keys; guard each counter). Keep every rule as strong as it is now, keep every story passing (update the events they expect), and keep ui/app.json working (views may change to fold the new events). Then call check and prove. If a rule truly needs an open-ended list, leave it and say so.` });
        continue;
      }
      if (upgrade && provedOf(state.proof.report) < upgrade.proved) {
        for (const [p, c] of Object.entries(upgrade.files)) writeAgentFile(dir, p, c);
        Object.assign(state, upgrade.state);
      }
      turns++; break;
    }
    // The upgrade try ran out of turns without coming back green: keep the green build as it was.
    if (upgrade && turns + 1 >= upgrade.until) {
      for (const p of Object.keys(readAgentFiles(dir))) if (!(p in upgrade.files)) { try { rmSync(join(dir, p)); } catch {} }
      for (const [p, c] of Object.entries(upgrade.files)) writeAgentFile(dir, p, c);
      Object.assign(state, upgrade.state);
      emit({ type: "thinking", what: "kept the green build: the reshape did not come back green in time" });
      turns++; break;
    }
    // A rule that stays broken after two honest attempts is a question for the person.
    if (proveFails >= 2 && state.proof && !state.proof.ok) {
      const broken = state.proof.report?.rules?.find((r) => r.standing === "broken");
      if (broken?.story) return { status: "question", rule: broken.name, story: broken.story, cost, turns: turns + 1, files: readAgentFiles(dir), report: state.proof.report, lock: lockWithout(state.proof.report.lock, broken.name) };
    }
  }
  // Out of turns with every check passing but no proof yet: prove once before giving up.
  if (!allGreen() && checksPass() && !state.proof) { try { await runProve(); } catch {} }
  // Out of turns in the middle of the upgrade try: the green build from before it stands.
  if (upgrade && (!allGreen() || provedOf(state.proof?.report) < upgrade.proved)) {
    for (const p of Object.keys(readAgentFiles(dir))) if (!(p in upgrade.files)) { try { rmSync(join(dir, p)); } catch {} }
    for (const [p, c] of Object.entries(upgrade.files)) writeAgentFile(dir, p, c);
    Object.assign(state, upgrade.state);
  }
  const green = allGreen();
  // Brand imagery is made here on the runner (the fal key never reaches the sandbox or the app).
  const ui = state.ui?.spec ?? null;
  const assets = green && imagery && ui?.brand ? await makeImagery(ui.brand, emit, ui, brief) : {};
  return { status: green ? "green" : "stopped", cost, turns, files: readAgentFiles(dir), report: state.proof?.report, ui, assets };
}
