// The interview: one question at a time, recommended answer first. Each answer becomes a
// rule in plain words. A broken proof comes back as a question too.
import { chat, parseJson } from "./model.mjs";

const LANG = { en: "English", fr: "French", es: "Spanish" };

const SYSTEM = (lang) => `You interview a person about a piece of software they want, one decision at a time, so it can be built as an event-sourced domain model (things that decide requests, record facts, and refuse what breaks a rule). Write everything in ${LANG[lang] ?? "English"}.

Each reply is JSON only:
{
  "rule": null | {                      // the rule the LAST answer settles (null on the first turn)
    "id": "the decision id you were given",
    "story": "Given ..., when ..., then ...",   // one concrete example with names and numbers, max 220 chars
    "always": null | "a sentence that must hold in every case, e.g. 'A class never has more people than seats.'",
    "refusal": null | "PascalCaseRejectionName",
    "kind": "rule" | "setup"            // "setup" when the answer is about the app around the rules, not a rule of the business: who signs in, who runs the app and what only they may do, which photo or text something shows, who gets an email. "rule" for everything the business must always or never do (limits, cutoffs, prices, what is refused).
  },
  "next": null | {
    "question": "max 120 chars, one decision, with a concrete case",
    "why": "max 90 chars: what changes in the build",
    "branch": "2-3 word topic",
    "options": [ { "label": "max 40 chars", "detail": "max 90 chars" }, ... ]   // 2 to 4, your recommended answer FIRST, its detail says why
  },
  "done": false | true,
  "title": "on the first turn only: a 2-4 word name for the app, in the person's language"
}

Rules for questions: ask about the core rules first (what can never happen, who can do what, what happens at the limits). Never ask what an earlier answer settles. Use concrete names, numbers and times. Keep the whole interview to 4-7 questions for a small app; set "done": true (and "next": null) when the rules that matter are settled. Keep scope small enough to build in one sitting.

The finished app can have: sign-in by emailed link, card payments for an action, photo or document uploads, and email confirmations. When the brief involves any of these, the person decides them, so ask (as part of the 4-7 questions, most important first):
- who signs in, and what only the person running the app may do (as opposed to its members or customers);
- for anything paid: the exact amount and currency of each paid action. Never assume a price; a price only exists if the person states one, and its rule must say the amount ("A seat costs CA$15, paid before it is held").
No other outside systems (no SMS, maps, calendars or third-party accounts): do not ask about those.

What the finished app can do, so ask about these when the brief touches them (the person decides each one):
- Time: rules may depend on when something happens ("bookings close 2 hours before the class", "free cancellation until 24 hours before"), and the app can act by itself at a time (close bookings when the class starts, expire an offer after 2 hours). Ask for the exact cutoff.
- Reminders by email a set time before something ("the day before the class").
- Cancelling with the money back: ask whether a cancel refunds the payment, and until when; after that cutoff, whether cancelling is refused or frees the spot without a refund.
- Waitlists: when something is full, people can wait; when a spot frees up, the first person waiting gets it (or, for a paid spot, gets an offer to pay for it within a time limit). Ask which.
- Repeating schedules: the owner adds a weekly class once for several weeks.
- Memberships billed each month or year, class packs (a set of credits bought once), member prices. Ask the amount, what a membership gives (credits per month, a member price), and what happens when it ends.
- Who may join: anyone with an email address, or only people the owner invites. Ask when the brief sounds private (a club, a team, a group of families).
- Tickets: each booking can come with a QR code ticket that staff scan at the door (and add to a calendar). Ask whether people show a ticket at the door.
- Group bookings: one person booking several places at once (and paying for all). Ask the most places one booking may take.
- Late-cancel fees: a cancel inside the cutoff can keep part of the payment. Ask how much, if the brief mentions late cancels.
Discount codes, gift cards, two-step sign-in, signing in with Apple or Google, notifications on phones, messages to everyone booked, a booking widget for the owner's own site and importing a spreadsheet come with every app: do not ask about them.
Still not available: a map of reserved seats, SMS, and connecting to other services (maps, accounting): do not offer those.`;

export async function grillStep({ brief, decisions = [], lastAnswer, lang = "en" }) {
  const history = decisions.map((d) => `${d.id} [${d.branch}] Q: ${d.question}\nA: ${d.answer}${d.story ? `\nRule: ${d.story}` : ""}`).join("\n\n");
  const user = [
    `Brief: ${brief}`,
    history ? `Settled so far:\n${history}` : "Nothing settled yet.",
    lastAnswer ? `The person just answered ${lastAnswer.id} ("${lastAnswer.question}") with: ${lastAnswer.answer}\nWrite its rule (id ${lastAnswer.id}), then the next question or done.` : "Ask the first question. rule is null.",
  ].join("\n\n");
  const { message, cost } = await chat([{ role: "system", content: SYSTEM(lang) }, { role: "user", content: user }], { json: true, maxTokens: 6000 });
  const out = parseJson(message.content);
  if (out.next?.options) out.next.options = out.next.options.slice(0, 4);
  return { ...out, cost };
}

// A rule the prover broke, turned into the next question for the person. Its own instructions:
// the interview's reply shape does not fit here.
const BREAK = (lang) => `A checker tried sequences of requests against an app's rules and found one that breaks a rule. You turn that into one question for the person who is having the app built, who is not a programmer. Write everything in ${LANG[lang] ?? "English"}. No code, no type names, no ids in brackets.

Reply with JSON only:
{
  "steps": ["what happens first, in plain words", "then ...", "..."],   // the sequence as 2 to 5 short steps, with the names and numbers it uses; the last step is where the rule breaks
  "question": "max 140 chars: what should happen in that exact case?",
  "why": "max 90 chars: which rule is at stake",
  "branch": "2-3 word topic",
  "options": [ { "label": "max 40 chars", "detail": "max 90 chars" } ]   // 2 to 4; the one that keeps the rule FIRST
}`;
export async function questionFromBreak({ brief, decisions, rule, story, lang = "en" }) {
  const user = `Brief: ${brief}\n\nRules so far:\n${decisions.map((d) => `${d.id}: ${d.always ?? d.story ?? ""}`).join("\n")}\n\nThe rule that broke: "${rule}"\nThe sequence that breaks it:\n${story}`;
  const { message, cost } = await chat([{ role: "system", content: BREAK(lang) }, { role: "user", content: user }], { json: true, maxTokens: 4000 });
  const out = parseJson(message.content);
  const steps = (Array.isArray(out.steps) ? out.steps : []).map((s) => String(s).slice(0, 200)).slice(0, 6);
  return { question: String(out.question ?? "").slice(0, 200), why: String(out.why ?? "").slice(0, 140), branch: String(out.branch ?? "").slice(0, 40), options: (Array.isArray(out.options) ? out.options : []).slice(0, 4), cost, fromProof: { rule, story, steps } };
}
